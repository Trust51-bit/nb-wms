// Smoke test of a built executable. Two runs, each starting the executable, waiting for the API,
// logging in as the demo admin, reading the dashboard and the home page, then stopping it:
//   1. NBWMS_DEMO_DIR points at a temp dir;
//   2. no override: the executable is copied into a folder whose name contains a space, started
//      from another working directory, and must create `nbwms-dati` next to itself.
// Runs the same on every OS. Usage: node scripts/smoke.mjs <executable> [--rosetta]
//   --rosetta runs an Intel macOS binary through `arch -x86_64` (Apple Silicon runners).
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';

const PORT = 8432;
const BASE = `http://127.0.0.1:${PORT}`;
const START_TIMEOUT_MS = 60_000;
const POLL_MS = 500;
const STOP_TIMEOUT_MS = 10_000;
const DATA_DIR_NAME = 'nbwms-dati';

const [exe, ...flags] = process.argv.slice(2);
if (exe === undefined) {
  console.error('Uso: node smoke.mjs <eseguibile> [--rosetta]');
  process.exit(2);
}
const rosetta = flags.includes('--rosetta');
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

function start(file, { env, cwd }) {
  const args = ['--no-browser', '--porta', String(PORT)];
  const [command, full] = rosetta ? ['arch', ['-x86_64', file, ...args]] : [file, args];
  const child = spawn(command, full, {
    env: { ...process.env, ...env },
    cwd,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const state = { output: '', exited: false, child };
  child.stdout.on('data', (chunk) => (state.output += chunk));
  child.stderr.on('data', (chunk) => (state.output += chunk));
  child.on('exit', (code) => {
    state.exited = true;
    state.output += `\n[processo terminato con codice ${code}]`;
  });
  return state;
}

async function waitForApi(state) {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline && !state.exited) {
    try {
      const response = await fetch(`${BASE}/api/v1/openapi.json`);
      if (response.status === 200) return;
    } catch {
      // not listening yet
    }
    await sleep(POLL_MS);
  }
  throw new Error('il server non risponde su /api/v1/openapi.json');
}

async function checkApi() {
  const login = await fetch(`${BASE}/api/v1/sessione`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ utente: 'admin@demo.nbwms', password: 'demo' }),
  });
  expect(login.status === 200, `login: stato ${login.status}`);
  const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
  const dash = await fetch(`${BASE}/api/v1/cruscotto`, { headers: { cookie } });
  expect(dash.status === 200, `cruscotto: stato ${dash.status}`);
  const body = await dash.json();
  expect(body.dati.articoli_a_stock > 0, 'cruscotto: nessun articolo a stock');
  const home = await fetch(`${BASE}/`);
  const html = await home.text();
  expect(
    home.status === 200 && html.includes('id="radice"'),
    'la pagina iniziale non contiene l’app',
  );
  return body.dati.articoli_a_stock;
}

async function stop(state) {
  state.child.kill();
  const deadline = Date.now() + STOP_TIMEOUT_MS;
  while (!state.exited && Date.now() < deadline) await sleep(100);
  await sleep(500);
}

/** Starts the executable, runs the API checks, always stops it; returns the stock count. */
async function runOnce(label, file, options, extraCheck = () => {}) {
  const state = start(file, options);
  try {
    await waitForApi(state);
    const stock = await checkApi();
    extraCheck();
    console.log(`Smoke OK (${label}): ${stock} articoli a stock`);
  } catch (error) {
    throw new Error(`${label}: ${error.message}\n--- output dell'eseguibile ---\n${state.output}`);
  } finally {
    await stop(state);
  }
}

const cleanup = (dir) =>
  rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
const dirs = [];
let failed = false;
try {
  const dataDir = mkdtempSync(join(tmpdir(), 'nbwms-smoke-'));
  dirs.push(dataDir);
  await runOnce('NBWMS_DEMO_DIR', resolve(exe), {
    env: { NBWMS_DEMO_DIR: dataDir },
    cwd: tmpdir(),
  });

  const root = mkdtempSync(join(tmpdir(), 'nbwms-smoke-'));
  dirs.push(root);
  const folder = join(root, 'prova NB WMS');
  mkdirSync(folder);
  const copy = join(folder, basename(exe));
  copyFileSync(resolve(exe), copy);
  const elsewhere = mkdtempSync(join(tmpdir(), 'nbwms-cwd-'));
  dirs.push(elsewhere);
  const env = { NBWMS_DEMO_DIR: '' }; // an empty value means "no override"
  await runOnce('cartella con spazio, senza NBWMS_DEMO_DIR', copy, { env, cwd: elsewhere }, () =>
    expect(
      existsSync(join(folder, DATA_DIR_NAME)),
      `manca ${DATA_DIR_NAME} accanto all'eseguibile`,
    ),
  );
} catch (error) {
  failed = true;
  console.error(`Smoke FALLITO: ${error.message}`);
} finally {
  for (const dir of dirs) cleanup(dir);
}
process.exit(failed ? 1 : 0);
