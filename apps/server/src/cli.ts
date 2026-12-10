import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import { reconcileBalances } from '@nbwms/domain';
import { canonicalId, DomainError, type Scope } from '@nbwms/shared';
import type { Kysely } from 'kysely';
import {
  createToken,
  ensureTechnicalUser,
  isScope,
  listTokens,
  revokeToken,
  TOKEN_NAME,
  type TokenSummary,
  tokenExpiryOf,
} from './auth.js';
import { ConfigError, DEFAULT_DB_PATH, loadConfig, type ServerConfig } from './config.js';
import { runDemo } from './demo.js';
import { assertWebhookSecret, OutboxWorker, purgeOutbox } from './outbox-worker.js';
import { scheduleDaily } from './scheduler.js';
import { startServer } from './server.js';
import { purgeExpiredSessions } from './sessions.js';
import { createShutdown } from './shutdown.js';
import { asStartupError, StartupError } from './startup-errors.js';
import { guardOutput, stdoutHasFailed, writeConfirmed, writeLine } from './stdio.js';

// `nbwms` command line (design §Obiettivi 8): serve, token crea|revoca|elenco, verifica-saldi.
// Messages are Italian; the clear token is printed once, by `token crea` only.
// The executable entry point is bin/nbwms.mjs, which calls main().

export type CliIo = {
  env: Readonly<Record<string, string | undefined>>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
  /** Like stdout, but resolves only when the text was delivered and rejects when it was not. */
  stdoutConfirmed?: (text: string) => Promise<void>;
  /** True once a write to stdout failed (closed pipe). */
  outputFailed?: () => boolean;
};

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

const IDLE_SWEEP_MS = 200;
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

const USAGE = [
  'Uso:',
  '  nbwms serve [--config file.json]',
  '  nbwms token crea --nome <nome> --ambiti a,b [--scade AAAA-MM-GG] [--config file.json]',
  '  nbwms token revoca <id> [--config file.json]',
  '  nbwms token elenco [--config file.json]',
  '  nbwms verifica-saldi [--config file.json]',
  '  nbwms demo [--porta N] [--no-browser]',
  '  nbwms --help',
  '',
  'Il database è quello indicato da NBWMS_DB (o "dbPath" nel file di configurazione);',
  `se manca è ${DEFAULT_DB_PATH} nella cartella corrente. Solo "serve" crea un database nuovo.`,
  '"demo" usa un proprio database di prova (nbwms-demo.sqlite nella cartella nbwms-dati), lo popola con dati',
  'di esempio e apre l’interfaccia nel browser; la porta preferita è 8420.',
].join('\n');

class UsageError extends Error {}

const defaultIo: CliIo = {
  env: process.env,
  stdout: (line) => writeLine(process.stdout, line),
  stderr: (line) => writeLine(process.stderr, line),
  stdoutConfirmed: (text) => writeConfirmed(process.stdout, text),
  outputFailed: stdoutHasFailed,
};

/** Runs one CLI invocation and returns the exit code (0 ok, 1 failure, 2 usage). */
export async function main(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  if (io === defaultIo) guardOutput();
  try {
    return await dispatch(argv, io);
  } catch (error) {
    return reportError(error, io);
  }
}

const OPTION_NAMES = ['config', 'nome', 'ambiti', 'scade', 'porta'] as const;

type Parsed = {
  options: Partial<Record<(typeof OPTION_NAMES)[number], string>>;
  positionals: string[];
  help: boolean;
  noBrowser: boolean;
};

function parseCommandLine(argv: readonly string[]): Parsed {
  let parsed: ReturnType<typeof parseRaw>;
  try {
    parsed = parseRaw(argv);
  } catch (error) {
    if (isParseArgsError(error)) throw new UsageError(describeParseError(error as Error));
    throw error;
  }
  const options: Parsed['options'] = {};
  for (const name of OPTION_NAMES) {
    const given = parsed.values[name];
    if (given === undefined) continue;
    if (given.length > 1) throw new UsageError(`L’opzione --${name} è indicata più di una volta.`);
    options[name] = given[0] as string;
  }
  return {
    options,
    positionals: parsed.positionals,
    help: parsed.values.help === true,
    noBrowser: parsed.values['no-browser'] === true,
  };
}

function parseRaw(argv: readonly string[]) {
  return parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      config: { type: 'string', multiple: true },
      nome: { type: 'string', multiple: true },
      ambiti: { type: 'string', multiple: true },
      scade: { type: 'string', multiple: true },
      porta: { type: 'string', multiple: true },
      'no-browser': { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
}

/** node:util's English parse errors, in Italian. */
function describeParseError(error: Error): string {
  const option = /'([^']+)'/.exec(error.message)?.[1]?.replace(/ <value>$/, '') ?? '';
  const code = (error as Error & { code?: string }).code;
  if (code === 'ERR_PARSE_ARGS_UNKNOWN_OPTION') return `Opzione sconosciuta: ${option}`;
  if (/does not take an argument/.test(error.message)) {
    return `L’opzione ${option} non accetta un valore.`;
  }
  if (code === 'ERR_PARSE_ARGS_INVALID_OPTION_VALUE') {
    return `Manca il valore dell’opzione ${option} (un valore che inizia con "-" va scritto ${option}=valore).`;
  }
  return 'Argomenti non validi.';
}

type Command =
  | { kind: 'serve' }
  | { kind: 'verifica-saldi' }
  | { kind: 'demo'; port?: number; noBrowser: boolean }
  | { kind: 'token-crea'; input: TokenInput }
  | { kind: 'token-revoca'; id: number }
  | { kind: 'token-elenco' };

/** Checks the words and flags of the command line: no config file or database is touched. */
function parseCommand(parsed: Parsed): Command {
  const [command, sub, ...rest] = parsed.positionals;
  const expectNoMore = (extra: readonly string[]) => {
    if (extra.length > 0) throw new UsageError(`Argomenti inattesi: ${extra.join(' ')}`);
  };
  if (command !== 'demo' && (parsed.options.porta !== undefined || parsed.noBrowser)) {
    throw new UsageError('--porta e --no-browser valgono solo per "demo".');
  }
  if (command === 'demo') {
    expectNoMore(parsed.positionals.slice(1));
    const port = demoPort(parsed.options.porta);
    return { kind: 'demo', noBrowser: parsed.noBrowser, ...(port === undefined ? {} : { port }) };
  }
  if (command === 'serve') {
    expectNoMore(parsed.positionals.slice(1));
    return { kind: 'serve' };
  }
  if (command === 'verifica-saldi') {
    expectNoMore(parsed.positionals.slice(1));
    return { kind: 'verifica-saldi' };
  }
  if (command === 'token' && sub === 'crea') {
    expectNoMore(rest);
    return { kind: 'token-crea', input: tokenInput(parsed.options) };
  }
  if (command === 'token' && sub === 'revoca') {
    expectNoMore(rest.slice(1));
    return { kind: 'token-revoca', id: tokenId(rest[0]) };
  }
  if (command === 'token' && sub === 'elenco') {
    expectNoMore(rest);
    return { kind: 'token-elenco' };
  }
  throw new UsageError(`Comando sconosciuto: ${parsed.positionals.join(' ') || '(nessuno)'}`);
}

async function dispatch(argv: readonly string[], io: CliIo): Promise<number> {
  const parsed = parseCommandLine(argv);
  if (parsed.help) {
    io.stdout(USAGE);
    return EXIT_OK;
  }
  const command = parseCommand(parsed);
  if (command.kind === 'demo') return demo(command, io);
  const config = loadConfig(parsed.options.config, io.env);
  if (command.kind === 'serve') return serve(config, io);
  const code = await runDatabaseCommand(command, config, io);
  if (code === EXIT_OK && io.outputFailed?.() === true) {
    io.stderr('Impossibile scrivere sull’output (chiuso o non disponibile).');
    return EXIT_FAILURE;
  }
  return code;
}

function runDatabaseCommand(
  command: Exclude<Command, { kind: 'serve' } | { kind: 'demo' }>,
  config: ServerConfig,
  io: CliIo,
): Promise<number> {
  switch (command.kind) {
    case 'verifica-saldi':
      return withDb(config, (db) => verifyBalances(db, io));
    case 'token-crea':
      return withDb(config, (db) => createTokenCommand(db, command.input, io));
    case 'token-revoca':
      return withDb(config, (db) => revokeTokenCommand(db, command.id, io));
    case 'token-elenco':
      return withDb(config, (db) => listCommand(db, io));
  }
}

const MAX_PORT = 65_535;

function demoPort(value: string | undefined): number | undefined {
  if (value === undefined) return undefined;
  const port = /^\d{1,5}$/.test(value) ? Number(value) : Number.NaN;
  if (!(port >= 0 && port <= MAX_PORT)) {
    throw new UsageError('--porta deve essere un numero intero tra 0 e 65535.');
  }
  return port;
}

function demo(command: Extract<Command, { kind: 'demo' }>, io: CliIo): Promise<number> {
  return runDemo(
    { noBrowser: command.noBrowser, ...(command.port === undefined ? {} : { port: command.port }) },
    io,
  );
}

type TokenInput = { nome: string; ambiti: Scope[]; scadeIl?: string };

function tokenInput(values: { nome?: string; ambiti?: string; scade?: string }): TokenInput {
  const nome = values.nome?.trim() ?? '';
  if (!TOKEN_NAME.test(nome)) {
    throw new UsageError('--nome obbligatorio: lettere minuscole, cifre e trattini (max 50).');
  }
  const ambiti = [
    ...new Set(
      (values.ambiti ?? '')
        .split(',')
        .map((scope) => scope.trim())
        .filter(Boolean),
    ),
  ];
  const unknown = ambiti.filter((scope) => !isScope(scope));
  if (ambiti.length === 0 || unknown.length > 0) {
    throw new UsageError(
      `--ambiti obbligatorio; ambiti non validi: ${unknown.join(', ') || '(nessuno)'}`,
    );
  }
  const scadeIl = values.scade === undefined ? undefined : endOfDay(values.scade);
  return { nome, ambiti: ambiti as Scope[], ...(scadeIl === undefined ? {} : { scadeIl }) };
}

function endOfDay(date: string): string {
  const expiry = tokenExpiryOf(date);
  if (expiry.ok) return expiry.scadeIl;
  throw new UsageError(
    expiry.motivo === 'formato'
      ? '--scade deve essere una data valida nel formato AAAA-MM-GG.'
      : '--scade deve essere una data nel futuro.',
  );
}

function tokenId(value: string | undefined): number {
  const parsed = canonicalId.safeParse(value);
  if (!parsed.success) {
    throw new UsageError('Indica l’id del token da revocare: solo cifre, senza zeri iniziali.');
  }
  return parsed.data;
}

/** Opens an EXISTING database (only `serve` creates one) and migrates it. */
async function withDb(config: ServerConfig, fn: (db: Kysely<DB>) => Promise<number>) {
  const path = resolve(config.dbPath);
  if (!existsSync(path)) {
    throw new StartupError(
      `Database non trovato: ${path}. Controlla NBWMS_DB (o "dbPath" nel file di configurazione); solo "nbwms serve" crea un database nuovo.`,
    );
  }
  let handle: ReturnType<typeof openDatabase> | undefined;
  try {
    handle = openDatabase(path);
    await migrateToLatest(handle.db);
  } catch (error) {
    await handle?.close();
    throw asStartupError(error, { dbPath: path });
  }
  try {
    return await fn(handle.db);
  } finally {
    await handle.close();
  }
}

async function createTokenCommand(db: Kysely<DB>, input: TokenInput, io: CliIo): Promise<number> {
  const idUtenteTecnico = await ensureTechnicalUser(db, input.nome);
  const { id, token } = await createToken(db, { ...input, tipo: 'integrazione', idUtenteTecnico });
  const text = [
    `Token ${id} creato per "${input.nome}" (ambiti: ${input.ambiti.join(', ')}).`,
    'Copialo ora: non sarà più mostrato.',
    token,
  ].join('\n');
  try {
    // One single write, confirmed: a token nobody saw must not stay active.
    await (io.stdoutConfirmed ?? (async (line: string) => io.stdout(line)))(text);
  } catch {
    await revokeToken(db, id);
    io.stderr(
      `Impossibile mostrare il token (output chiuso): il token ${id} è stato revocato. Riprova con l’output su un terminale o su un file.`,
    );
    return EXIT_FAILURE;
  }
  return EXIT_OK;
}

async function revokeTokenCommand(db: Kysely<DB>, id: number, io: CliIo): Promise<number> {
  if (await revokeToken(db, id)) {
    io.stdout(`Token ${id} revocato.`);
    return EXIT_OK;
  }
  io.stderr(`Token ${id} inesistente o già revocato.`);
  return EXIT_FAILURE;
}

async function listCommand(db: Kysely<DB>, io: CliIo): Promise<number> {
  const tokens = await listTokens(db);
  if (tokens.length === 0) io.stdout('Nessun token.');
  for (const token of tokens) io.stdout(describeToken(token));
  return EXIT_OK;
}

function describeToken(token: TokenSummary): string {
  const stato = token.revocato_il === null ? 'attivo' : `revocato il ${token.revocato_il}`;
  const scadenza = token.scade_il === null ? 'senza scadenza' : `scade il ${token.scade_il}`;
  return `${token.id_token}\t${token.nome}\t${token.tipo}\t${token.ambiti.join(',')}\t${scadenza}\t${stato}`;
}

type NightlyJobs = {
  verify: (db: Kysely<DB>, io: CliIo) => Promise<number>;
  purge: (db: Kysely<DB>) => Promise<number>;
  purgeSessions: (db: Kysely<DB>) => Promise<number>;
};

/** Runs the nightly jobs independently: one failing is reported and does not skip the other. */
export async function runNightlyJobs(
  db: Kysely<DB>,
  io: CliIo,
  overrides: Partial<NightlyJobs> = {},
): Promise<void> {
  const jobs: NightlyJobs = {
    verify: verifyBalances,
    purge: purgeOutbox,
    purgeSessions: purgeExpiredSessions,
    ...overrides,
  };
  try {
    await jobs.verify(db, io);
  } catch (error) {
    io.stderr(`Verifica saldi notturna fallita: ${errorMessage(error)}`);
  }
  try {
    await jobs.purge(db);
  } catch (error) {
    io.stderr(`Pulizia notturna avvisi fallita: ${errorMessage(error)}`);
  }
  try {
    await jobs.purgeSessions(db);
  } catch (error) {
    io.stderr(`Pulizia notturna sessioni fallita: ${errorMessage(error)}`);
  }
}

async function verifyBalances(db: Kysely<DB>, io: CliIo): Promise<number> {
  const report = await reconcileBalances(db);
  if (report.divergent.length === 0) {
    io.stdout(`Saldi verificati: ${report.checked}, nessuna divergenza.`);
    return EXIT_OK;
  }
  io.stdout(
    `Saldi verificati: ${report.checked}, ${report.divergent.length} divergenze (anomalie SALDO_DIVERGENTE aperte).`,
  );
  for (const d of report.divergent) {
    io.stdout(
      `- articolo ${d.idArticolo}, ubicazione ${d.idUbicazione}, stato ${d.stato}: saldo ${d.saldo}, atteso ${d.atteso}`,
    );
  }
  return EXIT_FAILURE;
}

async function serve(config: ServerConfig, io: CliIo): Promise<number> {
  assertWebhookSecret(config); // before anything listens or is created
  const dbPath = resolve(config.dbPath);
  let worker: OutboxWorker | undefined;
  let shutdown: ((reason: string, code?: number) => void) | undefined;
  let server: Awaited<ReturnType<typeof startServer>>;
  try {
    server = await startServer(
      { ...config, dbPath },
      {
        onCommitted: () => worker?.wake(),
        // Pino JSON lines go to stderr: stdout is for the human messages below, never mixed.
        logStream: process.stderr,
        onDatabaseLost: (message) => {
          io.stderr(message);
          shutdown?.('database perso', EXIT_FAILURE);
        },
      },
    );
  } catch (error) {
    throw asStartupError(error, { dbPath, host: config.host, port: config.port });
  }
  try {
    worker = new OutboxWorker(server.db, config, undefined, undefined, {
      onError: (error) => io.stderr(`Invio avvisi CRM fallito: ${errorMessage(error)}`),
    });
  } catch (error) {
    await server.close();
    throw error;
  }
  const outbox = worker;
  outbox.start();
  const reconcile = scheduleDaily(
    config.reconcileAt,
    () => runNightlyJobs(server.db, io),
    undefined,
    (error) => io.stderr(`Verifica saldi notturna fallita: ${errorMessage(error)}`),
  );
  io.stdout(`NB WMS in ascolto su ${server.address}`);
  io.stdout(`Database: ${dbPath}`);
  if (config.crm.webhookUrl === undefined) {
    io.stdout('Webhook CRM non configurato: gli avvisi restano in coda.');
  }
  if (!LOCAL_HOSTS.has(config.host)) {
    io.stderr(
      `Attenzione: il server ascolta su ${config.host}, raggiungibile da altri computer, e usa solo HTTP (non cifrato).`,
    );
  }
  shutdown = createShutdown({
    stopWork: async () => {
      reconcile.stop();
      await outbox.stop();
      // Keep-alive connections that go idle after the close began would hold it up.
      const sweep = setInterval(() => server.app.server.closeIdleConnections(), IDLE_SWEEP_MS);
      try {
        await server.close();
      } finally {
        clearInterval(sweep);
      }
    },
    forceConnections: () => server.app.server.closeAllConnections(),
    exit: (code) => process.exit(code),
    log: (line) => io.stderr(line),
  });
  const onSignal = (signal: string) => () => shutdown?.(signal);
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(signal, onSignal(signal));
  return EXIT_OK;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportError(error: unknown, io: CliIo): number {
  if (error instanceof UsageError || isParseArgsError(error)) {
    io.stderr((error as Error).message);
    io.stderr(USAGE);
    return EXIT_USAGE;
  }
  if (
    error instanceof ConfigError ||
    error instanceof DomainError ||
    error instanceof StartupError
  ) {
    io.stderr(error.message);
    return EXIT_FAILURE;
  }
  io.stderr(`Errore imprevisto: ${error instanceof Error ? error.message : String(error)}`);
  return EXIT_FAILURE;
}

function isParseArgsError(error: unknown): boolean {
  return (
    error instanceof TypeError && 'code' in error && String(error.code).startsWith('ERR_PARSE_ARGS')
  );
}
