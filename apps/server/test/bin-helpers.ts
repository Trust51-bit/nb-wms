import { type ChildProcess, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Helpers for the tests that run the real executable (`node bin/nbwms.mjs`, Node type stripping).

export const BIN = fileURLToPath(new URL('../bin/nbwms.mjs', import.meta.url));
export const SPAWN_TIMEOUT_MS = 30_000;
export const READY_TIMEOUT_MS = 20_000;
export const EXIT_TIMEOUT_MS = 10_000;
export const FETCH_TIMEOUT_MS = 3_000;
export const TEST_TIMEOUT_MS = 60_000;
const POLL_MS = 100;
const RM_RETRIES = 10;
const RM_RETRY_DELAY_MS = 200;

export function makeTempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

/** Windows keeps files locked for a moment after a process dies: retry the removal. */
export function removeDir(dir: string): void {
  rmSync(dir, {
    recursive: true,
    force: true,
    maxRetries: RM_RETRIES,
    retryDelay: RM_RETRY_DELAY_MS,
  });
}

export function runBin(env: NodeJS.ProcessEnv, args: string[]) {
  return spawnSync(process.execPath, [BIN, ...args], {
    env,
    encoding: 'utf8',
    timeout: SPAWN_TIMEOUT_MS,
  });
}

export function freePort(): Promise<number> {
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

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Resolves with the exit code (or null when killed by a signal) once the child is gone. */
export function exited(child: ChildProcess): Promise<number | null> {
  return new Promise((resolve) => {
    if (child.exitCode !== null || child.signalCode !== null) return resolve(child.exitCode);
    child.once('exit', (code) => resolve(code));
  });
}

export type ServeProcess = {
  readonly child: ChildProcess;
  readonly base: string;
  stdout(): string;
  stderr(): string;
  /** Rejects with the child's stderr in the message when it does not exit in time. */
  waitExit(timeoutMs?: number): Promise<number | null>;
  /** SIGKILL and wait for the process to be really gone (needed before removing its files). */
  kill(): Promise<void>;
};

/** Spawns `nbwms serve` on a free port and waits until the API answers. */
export async function startServe(env: NodeJS.ProcessEnv): Promise<ServeProcess> {
  const port = await freePort();
  const child = spawn(process.execPath, [BIN, 'serve'], {
    env: { ...env, NBWMS_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  let err = '';
  child.stdout?.on('data', (chunk) => {
    out += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    err += String(chunk);
  });
  const base = `http://127.0.0.1:${port}/api/v1`;
  const serve: ServeProcess = {
    child,
    base,
    stdout: () => out,
    stderr: () => err,
    async waitExit(timeoutMs = EXIT_TIMEOUT_MS) {
      const result = await Promise.race([
        exited(child),
        sleep(timeoutMs).then(() => 'timeout' as const),
      ]);
      if (result === 'timeout') {
        throw new Error(`il server non è terminato entro ${timeoutMs} ms. stderr:\n${err}`);
      }
      return result;
    },
    async kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited(child);
    },
  };
  try {
    await waitFor(
      async () => {
        const response = await fetch(`${base}/openapi.json`, {
          signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
        });
        return response.status === 200 ? response : undefined;
      },
      READY_TIMEOUT_MS,
      () => `stderr:\n${err}\nstdout:\n${out}`,
    );
  } catch (error) {
    await serve.kill();
    throw error;
  }
  return serve;
}

export async function waitFor<T>(
  attempt: () => Promise<T | undefined>,
  timeoutMs: number,
  context: () => string = () => '',
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const result = await attempt().catch(() => undefined);
    if (result !== undefined) return result;
    if (Date.now() > deadline) throw new Error(`timeout in attesa del server. ${context()}`);
    await sleep(POLL_MS);
  }
}

export type BinProcess = ServeProcess;

/** Spawns `nbwms <args>` and collects its output; the caller decides what to wait for. */
export function spawnBin(args: string[], env: NodeJS.ProcessEnv): BinProcess {
  const child = spawn(process.execPath, [BIN, ...args], { env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stdout?.on('data', (chunk) => {
    out += String(chunk);
  });
  child.stderr?.on('data', (chunk) => {
    err += String(chunk);
  });
  return {
    child,
    base: '',
    stdout: () => out,
    stderr: () => err,
    async waitExit(timeoutMs = EXIT_TIMEOUT_MS) {
      const result = await Promise.race([
        exited(child),
        sleep(timeoutMs).then(() => 'timeout' as const),
      ]);
      if (result === 'timeout')
        throw new Error(`non terminato in ${timeoutMs} ms. stderr:\n${err}`);
      return result;
    },
    async kill() {
      if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
      await exited(child);
    },
  };
}
