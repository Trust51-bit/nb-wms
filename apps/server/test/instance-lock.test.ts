import { type ChildProcess, spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { acquireInstanceLock, URL_FILE_NAME } from '../src/instance-lock.js';
import {
  exited,
  makeTempDir,
  removeDir,
  spawnBin,
  TEST_TIMEOUT_MS,
  waitFor,
} from './bin-helpers.js';

// The instance lock is held by the operating system (an exclusive SQLite lock): these tests use
// real separate processes, because that is the only way to exercise it.

const OWNER_SCRIPT = fileURLToPath(new URL('./fixtures/lock-owner.mjs', import.meta.url));
const UI_DIR = fileURLToPath(new URL('./fixtures/ui', import.meta.url));

let dir: string;
let dataDir: string;
const children: ChildProcess[] = [];

beforeEach(() => {
  dir = makeTempDir('nbwms-lock-');
  dataDir = join(dir, 'nbwms-dati');
  mkdirSync(dataDir);
});
afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    await exited(child);
  }
  removeDir(dir);
});

type Owner = { child: ChildProcess; lines: () => string[] };

function startOwner(folder: string, mode: 'url' | 'nourl'): Owner {
  const child = spawn(process.execPath, [OWNER_SCRIPT, folder, mode], {
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  children.push(child);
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
    lines: () => [...out.split('\n').filter(Boolean), ...(err ? [`ERR ${err}`] : [])],
  };
}

const answered = (owner: Owner, expected: string) =>
  waitFor(
    async () => (owner.lines().includes(expected) ? true : undefined),
    20_000,
    () => owner.lines().join('|'),
  );

const firstWord = (owner: Owner) =>
  waitFor(
    async () =>
      owner.lines().find((line) => line === 'OWNER' || line === 'BUSY' || line.startsWith('ERR')),
    20_000,
    () => owner.lines().join('|'),
  );

describe('instance lock (OS-level, separate processes)', () => {
  it(
    'two processes starting at once: exactly one owner (5 rounds)',
    async () => {
      for (let round = 0; round < 5; round += 1) {
        const folder = join(dir, `round-${round}`);
        mkdirSync(folder);
        const pair = [startOwner(folder, 'nourl'), startOwner(folder, 'nourl')];
        const words = await Promise.all(pair.map(firstWord));
        expect([...words].sort(), `round ${round}`).toEqual(['BUSY', 'OWNER']);
        for (const owner of pair) owner.child.kill('SIGKILL');
        await Promise.all(pair.map((owner) => exited(owner.child)));
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an owner killed with SIGKILL: a new starter acquires immediately',
    async () => {
      const owner = startOwner(dataDir, 'url');
      await answered(owner, 'URL');
      expect(acquireInstanceLock(dataDir)).toBeUndefined();
      owner.child.kill('SIGKILL');
      await exited(owner.child);
      const lock = acquireInstanceLock(dataDir);
      expect(lock).toBeDefined();
      // The dead owner's address must not survive for the new instance to be mistaken for.
      expect(() => readFileSync(join(dataDir, URL_FILE_NAME))).toThrow();
      lock?.release();
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'the second instance finds a live owner and gets its URL',
    async () => {
      const owner = startOwner(dataDir, 'url');
      await answered(owner, 'URL');
      const second = spawnBin(['demo', '--no-browser', '--porta', '0'], {
        ...process.env,
        NBWMS_DEMO_DIR: dir,
        NBWMS_UI_DIR: UI_DIR,
      });
      try {
        expect(await second.waitExit(30_000)).toBe(0);
        const published = readFileSync(join(dataDir, URL_FILE_NAME), 'utf8');
        expect(second.stdout()).toContain(`già in esecuzione su ${published}`);
      } finally {
        await second.kill();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'an owner that never publishes its URL: the second exits 1 and never takes over',
    async () => {
      const owner = startOwner(dataDir, 'nourl');
      await answered(owner, 'OWNER');
      const second = spawnBin(['demo', '--no-browser', '--porta', '0'], {
        ...process.env,
        NBWMS_DEMO_DIR: dir,
        NBWMS_UI_DIR: UI_DIR,
      });
      try {
        expect(await second.waitExit(30_000)).toBe(1);
        expect(second.stderr()).toContain('NB WMS è già in esecuzione (avvio in corso o bloccato)');
        expect(acquireInstanceLock(dataDir)).toBeUndefined(); // the owner still holds it
        expect(owner.child.exitCode).toBeNull();
      } finally {
        await second.kill();
      }
    },
    TEST_TIMEOUT_MS,
  );

  it('ignores a published URL that is not a loopback http address', async () => {
    const { readOwnerUrl } = await import('../src/instance-lock.js');
    writeFileSync(join(dataDir, URL_FILE_NAME), 'http://x&calc');
    expect(readOwnerUrl(dataDir)).toBeUndefined();
    writeFileSync(join(dataDir, URL_FILE_NAME), 'http://127.0.0.1:8420');
    expect(readOwnerUrl(dataDir)).toBe('http://127.0.0.1:8420');
  });

  it('releases the OS lock even when the URL file cannot be removed', () => {
    const lock = acquireInstanceLock(dataDir);
    expect(lock).toBeDefined();
    // A non-empty directory in place of the URL file makes rmSync throw.
    mkdirSync(join(dataDir, URL_FILE_NAME, 'dentro'), { recursive: true });
    expect(() => lock?.release()).not.toThrow();
    const again = acquireInstanceLock(dataDir);
    expect(again).toBeDefined();
    again?.release();
  });
});
