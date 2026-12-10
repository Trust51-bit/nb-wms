import { spawn } from 'node:child_process';
import { existsSync, readdirSync, unlinkSync } from 'node:fs';
import { connect, createServer } from 'node:net';
import { join } from 'node:path';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  BIN,
  EXIT_TIMEOUT_MS,
  exited,
  FETCH_TIMEOUT_MS,
  makeTempDir,
  removeDir,
  runBin,
  type ServeProcess,
  sleep,
  startServe,
  TEST_TIMEOUT_MS,
  waitFor,
} from './bin-helpers.js';

// Process-level hardening of the real executable (attack-3).

/** The graceful shutdown waits 10 s; a forced exit must come much sooner. */
const FORCED_EXIT_MAX_MS = 3_000;

let dir: string;
let dbFile: string;
let env: NodeJS.ProcessEnv;
let serve: ServeProcess | undefined;

beforeEach(() => {
  dir = makeTempDir('nbwms-binh-');
  dbFile = join(dir, 'nbwms.sqlite');
  env = { ...process.env, NBWMS_DB: dbFile };
});

afterEach(async () => {
  await serve?.kill();
  serve = undefined;
  removeDir(dir);
});

async function createDatabase() {
  const handle = openDatabase(dbFile);
  await migrateToLatest(handle.db);
  await handle.close();
}

describe('executable: database location', () => {
  it('A3-I-4 a CLI command on a missing database fails with an Italian message and the path', () => {
    const result = runBin(env, ['token', 'elenco']);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain(dbFile);
    expect(result.stderr).toMatch(/non trovato/);
    expect(result.stderr).not.toMatch(/\n\s+at /);
    expect(existsSync(dbFile)).toBe(false);
  });

  it('A3-I-3 :memory: is refused with an Italian message', () => {
    const result = runBin({ ...env, NBWMS_DB: ':memory:' }, ['token', 'elenco']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/memoria/);
  });
});

describe('executable: closed stdout', () => {
  it(
    'A3-I-1 token crea with a closed pipe: no stack trace, non-zero exit, token revoked',
    async () => {
      await createDatabase();
      const child = spawn(
        process.execPath,
        [BIN, 'token', 'crea', '--nome', 'pipe1', '--ambiti', 'wms:read'],
        { env, stdio: ['ignore', 'pipe', 'pipe'] },
      );
      let stderr = '';
      child.stderr?.on('data', (chunk) => {
        stderr += String(chunk);
      });
      child.stdout?.destroy(); // the reader goes away before the child prints anything
      const code = await exited(child);
      expect(code, stderr).not.toBe(0);
      expect(stderr).not.toMatch(/EPIPE|\n\s+at |node:events/);
      expect(stderr).toMatch(/revocato/);
      const list = runBin(env, ['token', 'elenco']);
      expect(list.stdout).toMatch(/pipe1.*revocato il/);
      expect(list.stdout).not.toMatch(/attivo/);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('executable: startup errors', () => {
  it('A3-I-6 a port in use: Italian message, the port, no stack trace', async () => {
    const busy = createServer();
    await new Promise<void>((resolve) => busy.listen(0, '127.0.0.1', resolve));
    const port = (busy.address() as { port: number }).port;
    try {
      const result = runBin({ ...env, NBWMS_PORT: String(port) }, ['serve']);
      expect(result.status).toBe(1);
      expect(result.stderr).toContain(String(port));
      expect(result.stderr).toMatch(/già in uso/);
      expect(result.stderr).not.toMatch(/\n\s+at |EADDRINUSE/);
    } finally {
      busy.close();
    }
  });

  it('A3-I-7 an invalid config file stops with the Italian list of problems', () => {
    const result = runBin({ ...env, NBWMS_PORT: '99999' }, ['serve']);
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/Configurazione non valida/);
  });
});

describe.skipIf(process.platform === 'win32')('executable: signals and database loss', () => {
  it(
    'A3-I-8 SIGHUP shuts down gracefully with exit 0 (Windows has no SIGHUP)',
    async () => {
      serve = await startServe(env);
      serve.child.kill('SIGHUP');
      expect(await serve.waitExit()).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'A3-I-9 a second signal while shutting down forces the exit (code 1, well before the timeout)',
    async () => {
      serve = await startServe(env);
      // A request that never completes keeps the graceful shutdown waiting.
      const stuck = connect(Number(new URL(serve.base).port), '127.0.0.1');
      stuck.on('error', () => {});
      stuck.write(
        'POST /api/v1/comandi/move-stock HTTP/1.1\r\nHost: x\r\nContent-Length: 100\r\n\r\n{',
      );
      await sleep(300);

      serve.child.kill('SIGTERM');
      const running = serve;
      await waitFor(
        async () => (/Arresto in corso/.test(running.stderr()) ? true : undefined),
        EXIT_TIMEOUT_MS,
      );
      await sleep(500);
      expect(serve.child.exitCode).toBeNull(); // still waiting for the stuck request

      const secondSignalAt = Date.now();
      serve.child.kill('SIGINT');
      const code = await serve.waitExit();
      stuck.destroy();

      expect(code).toBe(1);
      expect(Date.now() - secondSignalAt).toBeLessThan(FORCED_EXIT_MAX_MS); // not the 10 s timeout
      expect(serve.stderr()).toMatch(/Secondo segnale ricevuto durante l.arresto: uscita forzata/);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'A3-I-2 a deleted database file stops the server with an Italian error and exit 1',
    async () => {
      serve = await startServe(env);
      for (const name of readdirSync(dir)) unlinkSync(join(dir, name)); // db, -wal, -shm
      const write = await fetch(`${serve.base}/comandi/move-stock`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: '{}',
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      }).catch(() => undefined);
      // Never a 200: either the guard answers 503 or the server is already gone.
      if (write !== undefined) {
        expect(write.status).toBe(503);
        const body = (await write.json()) as { ok: boolean; errore: { messaggio: string } };
        expect(body.ok).toBe(false);
        expect(body.errore.messaggio).toMatch(/database/i);
      }
      expect(await serve.waitExit(EXIT_TIMEOUT_MS)).toBe(1);
      expect(serve.stderr()).toMatch(/cancellato o sostituito/);
      expect(serve.stderr()).toContain(dbFile);
    },
    TEST_TIMEOUT_MS,
  );

  it('A3-I-4 serve is the command that creates a missing database', async () => {
    serve = await startServe(env);
    expect(existsSync(dbFile)).toBe(true);
    expect(serve.stdout()).toContain(dbFile);
  });

  it('A3-I-7 serve warns when it listens beyond the local machine', async () => {
    // startServe polls 127.0.0.1, which a 0.0.0.0 listener also answers.
    serve = await startServe({ ...env, NBWMS_HOST: '0.0.0.0' });
    expect(serve.stderr()).toMatch(/solo HTTP/);
  });
});
