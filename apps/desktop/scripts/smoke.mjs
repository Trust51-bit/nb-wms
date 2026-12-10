// Smoke test of a built executable: starts it, waits for the API, logs in as the demo admin,
// reads the dashboard and the home page, then stops it. Runs the same on every OS.
// Usage: node scripts/smoke.mjs <executable> [--rosetta]
//   --rosetta runs an Intel macOS binary through `arch -x86_64` (Apple Silicon runners).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const PORT = 8432;
const BASE = `http://127.0.0.1:${PORT}`;
const START_TIMEOUT_MS = 60_000;
const POLL_MS = 500;

const [exe, ...flags] = process.argv.slice(2);
if (exe === undefined) {
  console.error('Uso: node smoke.mjs <eseguibile> [--rosetta]');
  process.exit(2);
}
const dataDir = mkdtempSync(join(tmpdir(), 'nbwms-smoke-'));
const [command, args] = flags.includes('--rosetta')
  ? ['arch', ['-x86_64', resolve(exe), '--no-browser', '--porta', String(PORT)]]
  : [resolve(exe), ['--no-browser', '--porta', String(PORT)]];
const child = spawn(command, args, {
  env: { ...process.env, NBWMS_DEMO_DIR: dataDir },
  stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
child.stdout.on('data', (chunk) => (output += chunk));
child.stderr.on('data', (chunk) => (output += chunk));
let exited = false;
child.on('exit', (code) => {
  exited = true;
  output += `\n[processo terminato con codice ${code}]`;
});

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

async function waitForApi() {
  const deadline = Date.now() + START_TIMEOUT_MS;
  while (Date.now() < deadline && !exited) {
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

function expect(condition, message) {
  if (!condition) throw new Error(message);
}

async function run() {
  await waitForApi();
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
  console.log(`Smoke OK: ${body.dati.articoli_a_stock} articoli a stock`);
}

let failed = false;
try {
  await run();
} catch (error) {
  failed = true;
  console.error(`Smoke FALLITO: ${error.message}\n--- output dell'eseguibile ---\n${output}`);
} finally {
  child.kill();
  await sleep(1000);
  rmSync(dataDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 500 });
}
process.exit(failed ? 1 : 0);
