import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Smoke test of the real executable: `node bin/nbwms.mjs` runs the .ts sources with Node's type
// stripping, which unit tests (run through vitest/esbuild) cannot exercise.

const BIN = fileURLToPath(new URL('../bin/nbwms.mjs', import.meta.url));
const SPAWN_TIMEOUT_MS = 30_000;
const READY_TIMEOUT_MS = 20_000;
const EXIT_TIMEOUT_MS = 10_000;
const POLL_MS = 100;
const TEST_TIMEOUT_MS = 60_000;

let dir: string;
let env: NodeJS.ProcessEnv;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-bin-'));
  env = { ...process.env, NBWMS_DB: join(dir, 'nbwms.sqlite') };
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

function runBin(args: string[]) {
  return spawnSync(process.execPath, [BIN, ...args], {
    env,
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT_MS,
  });
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      probe.close(() => resolve(port));
    });
  });
}

async function waitFor<T>(attempt: () => Promise<T | undefined>, timeoutMs: number): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await attempt().catch(() => undefined);
    if (result !== undefined) return result;
    if (Date.now() > deadline) throw new Error('timeout in attesa del server');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

function exited(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    if (child.exitCode !== null) return resolve(child.exitCode);
    child.once('exit', (code) => resolve(code));
  });
}

describe('nbwms executable (Node type stripping)', () => {
  it('lists tokens and exits 0', () => {
    const result = runBin(['token', 'elenco']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('creates a token and prints it', () => {
    const result = runBin(['token', 'crea', '--nome', 'prova', '--ambiti', 'wms:read']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/\S{20,}/);
  });

  it(
    'serves the API and stops cleanly on SIGTERM',
    async () => {
      const port = await freePort();
      const child = spawn(process.execPath, [BIN, 'serve'], {
        env: { ...env, NBWMS_PORT: String(port) },
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      let stderr = '';
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.stdout?.resume();
      const base = `http://127.0.0.1:${port}/api/v1`;
      try {
        const spec = await waitFor(async () => {
          const response = await fetch(`${base}/openapi.json`);
          return response.status === 200 ? response : undefined;
        }, READY_TIMEOUT_MS);
        expect(spec.status).toBe(200);
        const noToken = await fetch(`${base}/giacenze`);
        expect(noToken.status).toBe(401);
        expect(stderr).toBe('');
        if (process.platform === 'win32') return; // signals are unreliable on Windows
        child.kill('SIGTERM');
        const code = await Promise.race([
          exited(child),
          new Promise<string>((resolve) => setTimeout(() => resolve('timeout'), EXIT_TIMEOUT_MS)),
        ]);
        expect(code).toBe(0);
      } finally {
        child.kill('SIGKILL');
      }
    },
    TEST_TIMEOUT_MS,
  );
});
