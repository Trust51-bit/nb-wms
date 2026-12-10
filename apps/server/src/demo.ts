import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  accessSync,
  constants,
  linkSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { seedDemo } from '@nbwms/domain';
import { loadConfig } from './config.js';
import { hashPassword } from './passwords.js';
import { startServer } from './server.js';
import { createShutdown } from './shutdown.js';
import { asStartupError, StartupError } from './startup-errors.js';
import { loadUiAssetsFromDir, loadUiAssetsFromSea, type UiAssets } from './static-ui.js';

// `nbwms demo`: a populated demo database, the server on 127.0.0.1 with the web interface,
// and the browser opened on it. One running instance per data folder.

export const DATA_DIR_NAME = 'nbwms-dati';
export const DEMO_DB_NAME = 'nbwms-demo.sqlite';
export const LOCK_FILE_NAME = 'nbwms.lock';
export const DEFAULT_DEMO_PORT = 8420;
const PORT_ATTEMPTS = 20;
const LOCK_URL_WAIT_MS = 5_000;
const LOCK_POLL_MS = 100;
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

export type InstanceLock = { release(): void; setUrl(url: string): void };

/** The only address ever trusted from a lock file or handed to the OS to open. */
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/;
export const isLocalUrl = (value: string): boolean => LOCAL_URL.test(value);

const PROBE_TIMEOUT_MS = 1_000;
/** A lock file that cannot be parsed yet is "being written" for this long, then it is stale. */
const YOUNG_LOCK_MS = 2_000;

type LockContent = { pid: number; url?: string };
type RawLock = { raw: string; content: LockContent | undefined; ageMs: number };
export type Probe = (url: string) => Promise<boolean>;

/** True when something answers like NB WMS on the address (a reused pid proves nothing). */
const probeRunning: Probe = async (url) => {
  try {
    const response = await fetch(`${url.replace(/\/$/, '')}/api/v1/openapi.json`, {
      signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
    });
    return response.status === 200;
  } catch {
    return false;
  }
};

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function parseLock(raw: string): LockContent | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (typeof value !== 'object' || value === null) return undefined;
    const { pid, url } = value as Record<string, unknown>;
    if (typeof pid !== 'number') return undefined;
    if (url === undefined) return { pid };
    return typeof url === 'string' && isLocalUrl(url) ? { pid, url } : undefined;
  } catch {
    return undefined;
  }
}

function readLock(path: string): RawLock | undefined {
  try {
    const raw = readFileSync(path, 'utf8');
    return { raw, content: parseLock(raw), ageMs: Date.now() - statSync(path).mtimeMs };
  } catch {
    return undefined;
  }
}

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/** Writes the lock content to a private file and links it into place: never seen half-written. */
function createLockAtomically(path: string, content: LockContent): boolean {
  const temp = `${path}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
  writeFileSync(temp, JSON.stringify(content));
  try {
    linkSync(temp, path);
    return true;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') return false;
    throw error;
  } finally {
    rmSync(temp, { force: true });
  }
}

/**
 * Removes a lock judged stale. It is first moved aside (atomic), then checked: if what we moved
 * is not the stale content we looked at, a new owner got in between and the lock goes back.
 */
function removeStale(path: string, stale: RawLock): void {
  const aside = `${path}.stale.${process.pid}.${randomBytes(4).toString('hex')}`;
  try {
    renameSync(path, aside);
  } catch {
    return; // already gone or replaced
  }
  try {
    if (readFileSync(aside, 'utf8') === stale.raw) return;
    try {
      linkSync(aside, path);
    } catch {
      // someone else took the lock meanwhile: theirs wins
    }
  } finally {
    rmSync(aside, { force: true });
  }
}

type Verdict = { kind: 'stale' } | { kind: 'running'; url: string } | { kind: 'starting' };

async function judge(lock: RawLock, probe: Probe): Promise<Verdict> {
  if (lock.content === undefined) {
    return lock.ageMs < YOUNG_LOCK_MS ? { kind: 'starting' } : { kind: 'stale' };
  }
  if (!isAlive(lock.content.pid)) return { kind: 'stale' };
  if (lock.content.url === undefined) return { kind: 'starting' };
  return (await probe(lock.content.url))
    ? { kind: 'running', url: lock.content.url }
    : { kind: 'stale' };
}

/**
 * Takes the instance lock of a data folder, atomically. A live instance yields its URL (checked
 * with a probe: a reused pid alone proves nothing); a stale lock is replaced.
 */
export async function acquireInstanceLock(
  dataDir: string,
  probe: Probe = probeRunning,
): Promise<InstanceLock | { runningUrl: string }> {
  const path = join(dataDir, LOCK_FILE_NAME);
  const deadline = Date.now() + LOCK_URL_WAIT_MS;
  while (Date.now() <= deadline) {
    if (createLockAtomically(path, { pid: process.pid })) return ownedLock(path);
    const existing = readLock(path);
    if (existing === undefined) continue; // vanished: try again
    const verdict = await judge(existing, probe);
    if (verdict.kind === 'running') return { runningUrl: verdict.url };
    if (verdict.kind === 'stale') removeStale(path, existing);
    else await sleep(LOCK_POLL_MS);
  }
  throw new StartupError(
    `Un’altra copia di NB WMS sembra in avvio (file ${path}): riprova tra qualche secondo.`,
  );
}

function ownedLock(path: string): InstanceLock {
  return {
    release: () => rmSync(path, { force: true }),
    setUrl: (url) => {
      const temp = `${path}.${process.pid}.url`;
      writeFileSync(temp, JSON.stringify({ pid: process.pid, url }));
      renameSync(temp, path);
    },
  };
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

type Launcher = (
  command: string,
  args: string[],
) => { on(event: 'error', cb: () => void): void; unref(): void };

const defaultLauncher: Launcher = (command, args) =>
  spawn(command, args, { detached: true, stdio: 'ignore' });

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
  const [command, args] =
    platform === 'darwin'
      ? ['open', [url]]
      : platform === 'win32'
        ? ['cmd', ['/c', 'start', '""', url]]
        : ['xdg-open', [url]];
  const fallback = () => say(`Apri il browser su ${url}`);
  try {
    const child = launch(command as string, args as string[]);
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

/** Runs `nbwms demo`; resolves with the exit code once started (the server keeps the process alive). */
export async function runDemo(options: DemoOptions, io: DemoIo): Promise<number> {
  const dataDir = resolveDataDir(await executableDir(io.env), process.platform, io.env);
  const lock = await acquireInstanceLock(dataDir);
  if ('runningUrl' in lock) {
    io.stdout(`NB WMS demo è già in esecuzione su ${lock.runningUrl}.`);
    if (!options.noBrowser) openBrowser(lock.runningUrl, io.stdout);
    return 0;
  }
  const control: { shutdown?: (reason: string, code?: number) => void } = {};
  releaseOnSignals(lock, () => control.shutdown);
  process.on('exit', () => lock.release());
  const dbPath = join(dataDir, DEMO_DB_NAME);
  try {
    await prepareDatabase(dbPath);
    const port = await pickPort(options.port ?? DEFAULT_DEMO_PORT);
    return await startDemoServer({ dbPath, dataDir, port, lock, options, io, control });
  } catch (error) {
    lock.release();
    throw asStartupError(error, { dbPath, host: '127.0.0.1' });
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
};

async function startDemoServer({
  dbPath,
  dataDir,
  port,
  lock,
  options,
  io,
  control,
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
  lock.setUrl(server.address);
  control.shutdown = createShutdown({
    stopWork: async () => {
      try {
        await server.close();
      } finally {
        lock.release();
      }
    },
    forceConnections: () => server.app.server.closeAllConnections(),
    exit: (code) => process.exit(code),
    log: (line) => io.stderr(line),
  });
  announce(server.address, dataDir, ui.assets !== undefined, ui.dir, io);
  if (ui.assets !== undefined && !options.noBrowser) openBrowser(server.address, io.stdout);
  return 0;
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
