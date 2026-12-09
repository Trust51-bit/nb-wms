import { parseArgs } from 'node:util';
import { type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import { reconcileBalances } from '@nbwms/domain';
import { DomainError, type Scope } from '@nbwms/shared';
import type { Kysely } from 'kysely';
import {
  createToken,
  ensureTechnicalUser,
  isScope,
  listTokens,
  revokeToken,
  type TokenSummary,
} from './auth.js';
import { ConfigError, loadConfig, type ServerConfig } from './config.js';
import { OutboxWorker, purgeOutbox } from './outbox-worker.js';
import { scheduleDaily } from './scheduler.js';
import { startServer } from './server.js';

// `nbwms` command line (design §Obiettivi 8): serve, token crea|revoca|elenco, verifica-saldi.
// Messages are Italian; the clear token is printed once, by `token crea` only.
// The executable entry point is bin/nbwms.mjs, which calls main().

export type CliIo = {
  env: Readonly<Record<string, string | undefined>>;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
};

export const EXIT_OK = 0;
export const EXIT_FAILURE = 1;
export const EXIT_USAGE = 2;

const TOKEN_NAME = /^[a-z0-9][a-z0-9-]{0,49}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

const USAGE = [
  'Uso:',
  '  nbwms serve [--config file.json]',
  '  nbwms token crea --nome <nome> --ambiti a,b [--scade AAAA-MM-GG] [--config file.json]',
  '  nbwms token revoca <id> [--config file.json]',
  '  nbwms token elenco [--config file.json]',
  '  nbwms verifica-saldi [--config file.json]',
].join('\n');

class UsageError extends Error {}

const defaultIo: CliIo = {
  env: process.env,
  stdout: (line) => process.stdout.write(`${line}\n`),
  stderr: (line) => process.stderr.write(`${line}\n`),
};

/** Runs one CLI invocation and returns the exit code (0 ok, 1 failure, 2 usage). */
export async function main(argv: readonly string[], io: CliIo = defaultIo): Promise<number> {
  try {
    return await dispatch(argv, io);
  } catch (error) {
    return reportError(error, io);
  }
}

async function dispatch(argv: readonly string[], io: CliIo): Promise<number> {
  const { values, positionals } = parseArgs({
    args: [...argv],
    allowPositionals: true,
    options: {
      config: { type: 'string' },
      nome: { type: 'string' },
      ambiti: { type: 'string' },
      scade: { type: 'string' },
    },
  });
  const [command, sub, ...rest] = positionals;
  const config = loadConfig(values.config, io.env);
  if (command === 'serve') return serve(config, io);
  if (command === 'verifica-saldi') return withDb(config, (db) => verifyBalances(db, io));
  if (command === 'token' && sub === 'crea') {
    const input = tokenInput(values);
    return withDb(config, (db) => createTokenCommand(db, input, io));
  }
  if (command === 'token' && sub === 'revoca') {
    const id = tokenId(rest[0]);
    return withDb(config, (db) => revokeTokenCommand(db, id, io));
  }
  if (command === 'token' && sub === 'elenco') return withDb(config, (db) => listCommand(db, io));
  throw new UsageError(`Comando sconosciuto: ${positionals.join(' ') || '(nessuno)'}`);
}

type TokenInput = { nome: string; ambiti: Scope[]; scadeIl?: string };

function tokenInput(values: { nome?: string; ambiti?: string; scade?: string }): TokenInput {
  const nome = values.nome?.trim() ?? '';
  if (!TOKEN_NAME.test(nome)) {
    throw new UsageError('--nome obbligatorio: lettere minuscole, cifre e trattini (max 50).');
  }
  const ambiti = (values.ambiti ?? '')
    .split(',')
    .map((scope) => scope.trim())
    .filter(Boolean);
  const unknown = ambiti.filter((scope) => !isScope(scope));
  if (ambiti.length === 0 || unknown.length > 0) {
    throw new UsageError(
      `--ambiti obbligatorio; ambiti non validi: ${unknown.join(', ') || '(nessuno)'}`,
    );
  }
  const scadeIl = values.scade === undefined ? undefined : endOfDay(values.scade);
  return { nome, ambiti: ambiti as Scope[], ...(scadeIl === undefined ? {} : { scadeIl }) };
}

/** `AAAA-MM-GG` → last millisecond of that day (UTC): the token works through that day. */
function endOfDay(date: string): string {
  const instant = new Date(`${date}T23:59:59.999Z`);
  if (
    !ISO_DATE.test(date) ||
    Number.isNaN(instant.getTime()) ||
    !instant.toISOString().startsWith(date)
  ) {
    throw new UsageError('--scade deve essere una data valida nel formato AAAA-MM-GG.');
  }
  if (instant.getTime() <= Date.now()) {
    throw new UsageError('--scade deve essere una data nel futuro.');
  }
  return instant.toISOString();
}

function tokenId(value: string | undefined): number {
  const id = Number(value);
  if (value === undefined || !Number.isSafeInteger(id) || id <= 0) {
    throw new UsageError('Indica l’id numerico del token da revocare.');
  }
  return id;
}

async function withDb(config: ServerConfig, fn: (db: Kysely<DB>) => Promise<number>) {
  const handle = openDatabase(config.dbPath);
  try {
    await migrateToLatest(handle.db);
    return await fn(handle.db);
  } finally {
    await handle.close();
  }
}

async function createTokenCommand(db: Kysely<DB>, input: TokenInput, io: CliIo): Promise<number> {
  const idUtenteTecnico = await ensureTechnicalUser(db, input.nome);
  const { id, token } = await createToken(db, { ...input, tipo: 'integrazione', idUtenteTecnico });
  io.stdout(`Token ${id} creato per "${input.nome}" (ambiti: ${input.ambiti.join(', ')}).`);
  io.stdout('Copialo ora: non sarà più mostrato.');
  io.stdout(token);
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
  let worker: OutboxWorker | undefined;
  const server = await startServer(config, { onCommitted: () => worker?.wake() });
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
    () =>
      verifyBalances(server.db, io)
        .then(() => purgeOutbox(server.db))
        .then(() => undefined),
    undefined,
    (error) => io.stderr(`Verifica saldi notturna fallita: ${errorMessage(error)}`),
  );
  io.stdout(`NB WMS in ascolto su ${server.address}`);
  if (config.crm.webhookUrl === undefined) {
    io.stdout('Webhook CRM non configurato: gli avvisi restano in coda.');
  }
  const stop = () => {
    reconcile.stop();
    outbox
      .stop()
      .then(() => server.close())
      .then(
        () => process.exit(EXIT_OK),
        () => process.exit(EXIT_FAILURE),
      );
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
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
  if (error instanceof ConfigError || error instanceof DomainError) {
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
