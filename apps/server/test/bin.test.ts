import { join } from 'node:path';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FETCH_TIMEOUT_MS,
  makeTempDir,
  removeDir,
  runBin,
  type ServeProcess,
  startServe,
  TEST_TIMEOUT_MS,
} from './bin-helpers.js';

// Smoke test of the real executable: `node bin/nbwms.mjs` runs the .ts sources with Node's type
// stripping, which unit tests (run through vitest/esbuild) cannot exercise.

let dir: string;
let env: NodeJS.ProcessEnv;
let serve: ServeProcess | undefined;

beforeEach(() => {
  dir = makeTempDir('nbwms-bin-');
  env = { ...process.env, NBWMS_DB: join(dir, 'nbwms.sqlite') };
});

afterEach(async () => {
  // Wait for the child to be really gone: Windows refuses to remove files it still holds (EPERM).
  await serve?.kill();
  serve = undefined;
  removeDir(dir);
});

async function createDatabase() {
  const handle = openDatabase(join(dir, 'nbwms.sqlite'));
  await migrateToLatest(handle.db);
  await handle.close();
}

describe('nbwms executable (Node type stripping)', () => {
  it('lists tokens and exits 0', async () => {
    await createDatabase();
    const result = runBin(env, ['token', 'elenco']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
  });

  it('creates a token and prints it', async () => {
    await createDatabase();
    const result = runBin(env, ['token', 'crea', '--nome', 'prova', '--ambiti', 'wms:read']);
    expect(result.stderr).toBe('');
    expect(result.status).toBe(0);
    expect(result.stdout).toMatch(/\S{20,}/);
  });

  it(
    'serves the API, keeps logs on stderr and messages on stdout, and stops cleanly on SIGTERM',
    async () => {
      serve = await startServe(env);
      const noToken = await fetch(`${serve.base}/giacenze`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      expect(noToken.status).toBe(401);
      // A3-M-7: pino JSON lines on stderr, the Italian messages on stdout, never mixed.
      expect(serve.stdout()).toMatch(/NB WMS in ascolto su http/);
      expect(serve.stdout()).toContain(`Database: ${join(dir, 'nbwms.sqlite')}`);
      const logLines = serve.stderr().split('\n').filter(Boolean);
      expect(logLines.length).toBeGreaterThan(0);
      for (const line of logLines) expect(() => JSON.parse(line), line).not.toThrow();
      if (process.platform === 'win32') return; // signals are unreliable on Windows
      serve.child.kill('SIGTERM');
      expect(await serve.waitExit()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
