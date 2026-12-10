import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { seedDemo } from '@nbwms/domain';
import { loadConfig } from './config.js';
import {
  acquireInstanceLock,
  type InstanceLock,
  isLocalUrl,
  readOwnerUrl,
} from './instance-lock.js';
import { hashPassword } from './passwords.js';
import { startServer } from './server.js';
import { purgeExpiredSessions } from './sessions.js';
import { createShutdown } from './shutdown.js';
import { asStartupError, StartupError } from './startup-errors.js';
import { loadUiAssetsFromDir, loadUiAssetsFromSea, type UiAssets } from './static-ui.js';

// `nbwms demo`: a populated demo database, the server on 127.0.0.1 with the web interface,
// and the browser opened on it. One running instance per data folder.

export const DATA_DIR_NAME = 'nbwms-dati';
export const DEMO_DB_NAME = 'nbwms-demo.sqlite';
export const DEFAULT_DEMO_PORT = 8420;
const PORT_ATTEMPTS = 20;
const TRANSLOCATION_MARKER = '/AppTranslocation/';

type Env = Readonly<Record<string, string | undefined>>;

function isWritableDir(dir: string): boolean {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** The per-user data folder used when the executable's own folder cannot be written. */
function userDataDir(platform: NodeJS.Platform, env: Env, home: string): string {
  if (platform === 'win32') return join(env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'NB-WMS');
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'NB-WMS');
  return join(env.XDG_DATA_HOME ?? join(home, '.local', 'share'), 'nb-wms');
}

/** `<exeDir>/nbwms-dati` when writable, otherwise the user's data folder (also on macOS translocation). */
export function resolveDataDir(
  exeDir: string,
  platform: NodeJS.Platform = process.platform,
  env: Env = process.env,
  home: string = homedir(),
): string {
  const beside = join(exeDir, DATA_DIR_NAME);
  const translocated = exeDir.replaceAll('\\', '/').includes(TRANSLOCATION_MARKER);
  if (!translocated && isWritableDir(beside)) return beside;
  const fallback = userDataDir(platform, env, home);
  mkdirSync(fallback, { recursive: true });
  return fallback;
}

const PROBE_TIMEOUT_MS = 1_000;
const OWNER_RETRIES = 10;
const OWNER_RETRY_MS = 500;

export type Probe = (url: string) => Promise<boolean>;

/** True when something answers like NB WMS on the address. */
export const probeRunning: Probe = async (url) => {
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/api/v1/openapi.json`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status === 200;
  } catch {
    return false;
  }
};

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * The URL of the instance that owns the lock. It may still be starting or busy, so the answer is
 * awaited for a few seconds; when it never comes the caller must NOT take over (the owner is alive).
 */
export async function findRunningInstance(
  dataDir: string,
  probe: Probe = probeRunning,
  retries = OWNER_RETRIES,
  intervalMs = OWNER_RETRY_MS,
): Promise<string | undefined> {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    const url = readOwnerUrl(dataDir);
    if (url !== undefined && (await probe(url))) return url;
    await sleep(intervalMs);
  }
  return undefined;
}

function canListen(port: number): Promise<number | undefined> {
  return new Promise((resolveProbe) => {
    const probe = createServer();
    probe.once('error', () => resolveProbe(undefined));
    probe.listen(port, '127.0.0.1', () => {
      const address = probe.address();
      const bound = typeof address === 'object' && address !== null ? address.port : port;
      probe.close(() => resolveProbe(bound));
    });
  });
}

/** The first free port from `preferred` (port 0 asks the system for any free one). */
export async function pickPort(
  preferred = DEFAULT_DEMO_PORT,
  attempts = PORT_ATTEMPTS,
): Promise<number> {
  for (let offset = 0; offset < attempts; offset += 1) {
    const free = await canListen(preferred === 0 ? 0 : preferred + offset);
    if (free !== undefined) return free;
  }
  throw new StartupError(
    `Nessuna porta libera tra ${preferred} e ${preferred + attempts - 1}: chiudi altri programmi e riprova.`,
  );
}

export type LaunchSpec = { command: string; args: string[]; verbatim: boolean };

type Launcher = (spec: LaunchSpec) => {
  on(event: 'error', cb: () => void): void;
  unref(): void;
};

const defaultLauncher: Launcher = ({ command, args, verbatim }) =>
  spawn(command, args, {
    detached: true,
    stdio: 'ignore',
    ...(verbatim ? { windowsVerbatimArguments: true } : {}),
  });

/**
 * The command that opens `url` in the default browser. On Windows the whole `start "" "<url>"`
 * line is handed to cmd verbatim (Node would otherwise escape the empty title into `"\"\""`);
 * the caller has already checked the URL with isLocalUrl, so it holds no quote or metacharacter.
 */
export function browserCommand(url: string, platform: NodeJS.Platform): LaunchSpec {
  if (platform === 'darwin') return { command: 'open', args: [url], verbatim: false };
  if (platform === 'win32') {
    return { command: 'cmd', args: ['/d', '/s', '/c', `"start "" "${url}""`], verbatim: true };
  }
  return { command: 'xdg-open', args: [url], verbatim: false };
}

/** Opens the default browser; a failure is not fatal, the user is told the address instead. */
export function openBrowser(
  url: string,
  say: (line: string) => void,
  platform: NodeJS.Platform = process.platform,
  launch: Launcher = defaultLauncher,
): void {
  if (!isLocalUrl(url)) {
    say('Indirizzo non valido: non apro il browser.');
    return;
  }
  const fallback = () => say(`Apri il browser su ${url}`);
  try {
    const child = launch(browserCommand(url, platform));
    child.on('error', fallback);
    child.unref();
  } catch {
    fallback();
  }
}

export type DemoOptions = { port?: number; noBrowser: boolean };
export type DemoIo = {
  env: Env;
  stdout: (line: string) => void;
  stderr: (line: string) => void;
};

const WEB_DIST = fileURLToPath(new URL('../../web/dist', import.meta.url));

async function executableDir(env: Env): Promise<string> {
  const override = env.NBWMS_DEMO_DIR; // honoured only by `demo`
  if (override !== undefined && override !== '') return resolve(override);
  const sea = await import('node:sea');
  return sea.isSea() ? dirname(process.execPath) : process.cwd();
}

async function findUiAssets(env: Env): Promise<{ assets?: UiAssets; dir: string }> {
  const embedded = await loadUiAssetsFromSea();
  if (embedded !== undefined) return { assets: embedded, dir: 'incorporata' };
  const dir =
    env.NBWMS_UI_DIR !== undefined && env.NBWMS_UI_DIR !== ''
      ? resolve(env.NBWMS_UI_DIR)
      : WEB_DIST;
  const assets = loadUiAssetsFromDir(dir);
  return assets === undefined ? { dir } : { assets, dir };
}

async function prepareDatabase(dbPath: string): Promise<void> {
  const handle = openDatabase(dbPath);
  try {
    await migrateToLatest(handle.db);
    await seedDemo(handle.db, { hashPassword });
    await purgeExpiredSessions(handle.db); // the demo has no nightly jobs
  } finally {
    await handle.close();
  }
}

type SignalSource = { on(signal: string, listener: (signal: string) => void): unknown };

/**
 * From the moment the lock is taken, a signal releases it: while the server is not up yet the
 * process just leaves; afterwards the orderly shutdown (when it exists) takes over.
 */
export function releaseOnSignals(
  lock: InstanceLock,
  currentShutdown: () => ((reason: string, code?: number) => void) | undefined,
  exit: (code: number) => void = (code) => process.exit(code),
  source: SignalSource = process,
): void {
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
    source.on(signal, (received) => {
      const shutdown = currentShutdown();
      if (shutdown !== undefined) return shutdown(received);
      lock.release();
      exit(0);
    });
  }
}

async function reuseRunningInstance(
  dataDir: string,
  options: DemoOptions,
  io: DemoIo,
): Promise<number> {
  const url = await findRunningInstance(dataDir);
  if (url === undefined) {
    throw new StartupError(
      'NB WMS è già in esecuzione (avvio in corso o bloccato). Attendi qualche secondo e riprova; se il problema persiste chiudi l’altra finestra di NB WMS.',
    );
  }
  io.stdout(`NB WMS demo è già in esecuzione su ${url}.`);
  if (!options.noBrowser) openBrowser(url, io.stdout);
  return 0;
}

/** Test seams: the lock, the process-level hooks and the exit are replaceable. */
export type DemoDeps = {
  acquireLock?: (dataDir: string) => InstanceLock | undefined;
  signals?: SignalSource;
  exit?: (code: number) => void;
};

const NOT_WRITABLE_MESSAGE = (dataDir: string) =>
  `Non riesco a scrivere nella cartella dei dati (${dataDir}): sposta il programma in una cartella tua, per esempio Documenti, e riprova.`;

function takeLock(dataDir: string, deps: DemoDeps): InstanceLock | undefined {
  try {
    return (deps.acquireLock ?? acquireInstanceLock)(dataDir);
  } catch (error) {
    throw new StartupError(NOT_WRITABLE_MESSAGE(dataDir), { cause: error });
  }
}

/** Runs `nbwms demo`; resolves with the exit code once started (the server keeps the process alive). */
export async function runDemo(
  options: DemoOptions,
  io: DemoIo,
  deps: DemoDeps = {},
): Promise<number> {
  const dataDir = resolveDataDir(await executableDir(io.env), process.platform, io.env);
  const lock = takeLock(dataDir, deps);
  if (lock === undefined) return reuseRunningInstance(dataDir, options, io);
  const signals = deps.signals ?? process;
  const exit = deps.exit ?? ((code: number) => process.exit(code));
  const control: { shutdown?: (reason: string, code?: number) => void } = {};
  releaseOnSignals(lock, () => control.shutdown, exit, signals);
  signals.on('exit', () => lock.release());
  const dbPath = join(dataDir, DEMO_DB_NAME);
  let port = options.port ?? DEFAULT_DEMO_PORT;
  try {
    await prepareDatabase(dbPath);
    port = await pickPort(port);
    return await startDemoServer({ dbPath, dataDir, port, lock, options, io, control, exit });
  } catch (error) {
    lock.release();
    throw asStartupError(error, { dbPath, host: '127.0.0.1', port, modalita: 'demo' });
  }
}

type Started = {
  dbPath: string;
  dataDir: string;
  port: number;
  lock: InstanceLock;
  options: DemoOptions;
  io: DemoIo;
  control: { shutdown?: (reason: string, code?: number) => void };
  exit: (code: number) => void;
};

async function startDemoServer({
  dbPath,
  dataDir,
  port,
  lock,
  options,
  io,
  control,
  exit,
}: Started): Promise<number> {
  const ui = await findUiAssets(io.env);
  // No CRM webhook and no outbox worker: alerts stay queued, nothing leaves this computer.
  const config = loadConfig(undefined, {
    NBWMS_DB: dbPath,
    NBWMS_HOST: '127.0.0.1',
    NBWMS_PORT: String(port),
  });
  const server = await startServer(config, {
    logger: false,
    ...(ui.assets === undefined ? {} : { uiAssets: ui.assets }),
    onDatabaseLost: (message) => {
      io.stderr(message);
      control.shutdown?.('database perso', 1);
    },
  });
  try {
    publishUrl(lock, server.address, io);
    control.shutdown = createShutdown({
      stopWork: async () => {
        try {
          await server.close();
        } finally {
          lock.release();
        }
      },
      forceConnections: () => server.app.server.closeAllConnections(),
      exit,
      log: (line) => io.stderr(line),
    });
    announce(server.address, dataDir, ui.assets !== undefined, ui.dir, io);
    if (ui.assets !== undefined && !options.noBrowser) openBrowser(server.address, io.stdout);
    return 0;
  } catch (error) {
    // Never leave a server listening without the lock: runDemo releases the lock after this.
    await server.close().catch(() => undefined); // the original failure is the one to report
    throw error;
  }
}

/** The URL file only helps a second launch to find us; failing to write it is not fatal. */
function publishUrl(lock: InstanceLock, url: string, io: DemoIo): void {
  try {
    lock.setUrl(url);
  } catch {
    io.stderr(
      'Attenzione: non riesco a salvare l’indirizzo di NB WMS (forse un antivirus sta controllando il file). Il programma funziona lo stesso; se riapri NB WMS potrebbe chiederti di attendere.',
    );
  }
}

function announce(url: string, dataDir: string, hasUi: boolean, uiDir: string, io: DemoIo): void {
  io.stdout(`NB WMS demo in ascolto su ${url}`);
  io.stdout(`Cartella dati: ${dataDir}`);
  io.stdout('Utenti demo (password "demo"): admin, magazzino, logistica, consulta');
  if (!hasUi) {
    io.stdout(
      `Interfaccia grafica non trovata (${uiDir}): l’API funziona, ma la pagina web non è disponibile.`,
    );
  }
  io.stdout('Per chiudere premi Ctrl+C o chiudi questa finestra.');
}
