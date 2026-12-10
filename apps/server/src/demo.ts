import { spawn } from 'node:child_process';
import { accessSync, constants, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

type LockContent = { pid: number; url?: string };

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function readLock(path: string): LockContent | undefined {
  try {
    const value: unknown = JSON.parse(readFileSync(path, 'utf8'));
    if (typeof value !== 'object' || value === null) return undefined;
    const { pid, url } = value as Record<string, unknown>;
    if (typeof pid !== 'number') return undefined;
    return typeof url === 'string' ? { pid, url } : { pid };
  } catch {
    return undefined;
  }
}

function sleepSync(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Takes the instance lock of a data folder. A live lock yields the running instance's URL;
 * a stale one (its process is gone) is replaced.
 */
export function acquireInstanceLock(dataDir: string): InstanceLock | { runningUrl: string } {
  const path = join(dataDir, LOCK_FILE_NAME);
  const write = (content: LockContent, flag: 'wx' | 'w') =>
    writeFileSync(path, JSON.stringify(content), { flag });
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      write({ pid: process.pid }, 'wx');
      return {
        release: () => rmSync(path, { force: true }),
        setUrl: (url) => write({ pid: process.pid, url }, 'w'),
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
    const existing = readLock(path);
    if (existing === undefined || !isAlive(existing.pid)) {
      rmSync(path, { force: true });
      continue;
    }
    const url = waitForUrl(path, existing);
    if (url !== undefined) return { runningUrl: url };
  }
  throw new StartupError(
    `Un’altra copia di NB WMS sembra in avvio (file ${path}): riprova tra qualche secondo.`,
  );
}

function waitForUrl(path: string, first: LockContent): string | undefined {
  let current: LockContent | undefined = first;
  for (let waited = 0; waited <= LOCK_URL_WAIT_MS; waited += LOCK_POLL_MS) {
    if (current?.url !== undefined) return current.url;
    sleepSync(LOCK_POLL_MS);
    current = readLock(path);
    if (current !== undefined && !isAlive(current.pid)) return undefined;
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

/** Runs `nbwms demo`; resolves with the exit code once started (the server keeps the process alive). */
export async function runDemo(options: DemoOptions, io: DemoIo): Promise<number> {
  const dataDir = resolveDataDir(await executableDir(io.env), process.platform, io.env);
  const lock = acquireInstanceLock(dataDir);
  if ('runningUrl' in lock) {
    io.stdout(`NB WMS demo è già in esecuzione su ${lock.runningUrl}.`);
    if (!options.noBrowser) openBrowser(lock.runningUrl, io.stdout);
    return 0;
  }
  process.on('exit', () => lock.release());
  const dbPath = join(dataDir, DEMO_DB_NAME);
  try {
    await prepareDatabase(dbPath);
    const port = await pickPort(options.port ?? DEFAULT_DEMO_PORT);
    return await startDemoServer({ dbPath, dataDir, port, lock, options, io });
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
};

async function startDemoServer({
  dbPath,
  dataDir,
  port,
  lock,
  options,
  io,
}: Started): Promise<number> {
  const ui = await findUiAssets(io.env);
  // No CRM webhook and no outbox worker: alerts stay queued, nothing leaves this computer.
  const config = loadConfig(undefined, {
    NBWMS_DB: dbPath,
    NBWMS_HOST: '127.0.0.1',
    NBWMS_PORT: String(port),
  });
  let shutdown: ((reason: string, code?: number) => void) | undefined;
  const server = await startServer(config, {
    logger: false,
    ...(ui.assets === undefined ? {} : { uiAssets: ui.assets }),
    onDatabaseLost: (message) => {
      io.stderr(message);
      shutdown?.('database perso', 1);
    },
  });
  lock.setUrl(server.address);
  shutdown = createShutdown({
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
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'])
    process.on(signal, () => shutdown?.(signal));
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
