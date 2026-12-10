import { randomBytes } from 'node:crypto';
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

// One running demo per data folder, enforced by the operating system: the owner keeps an
// EXCLUSIVE SQLite lock on a dedicated file for as long as it lives, and the kernel drops it when
// the process dies (even by SIGKILL or a crash). No pid, no staleness judgement, no takeover.
// This module imports nothing from the project so tests can load it in a bare child process.

export const LOCK_FILE_NAME = 'nbwms.lock.sqlite';
export const URL_FILE_NAME = 'nbwms.url';

const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;

export type InstanceLock = { release(): void; setUrl(url: string): void };

/** The only address ever trusted from the URL file or handed to the OS to open. */
const LOCAL_URL = /^http:\/\/127\.0\.0\.1:\d{1,5}\/?$/;
export const isLocalUrl = (value: string): boolean => LOCAL_URL.test(value);

function isBusy(error: unknown): boolean {
  const { errcode, message } = error as { errcode?: number; message?: string };
  if (errcode === SQLITE_BUSY || errcode === SQLITE_LOCKED) return true;
  return /database is locked|busy/i.test(message ?? '');
}

/** Two starters opening the file together each hold a shared lock and both fail to upgrade it. */
const ATTEMPTS = 15;
const MIN_BACKOFF_MS = 10;
const BACKOFF_SPREAD_MS = 40;

function pause(ms: number): void {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/**
 * Takes the lock of a data folder, or returns undefined when a live instance already owns it.
 * A busy answer is retried briefly with a random pause: a real owner stays busy throughout, while
 * two simultaneous starters back off against each other and one of them gets through.
 */
export function acquireInstanceLock(dataDir: string): InstanceLock | undefined {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const db = tryLock(dataDir);
    if (db !== undefined) return ownedLock(dataDir, db);
    pause(MIN_BACKOFF_MS + Math.random() * BACKOFF_SPREAD_MS);
  }
  return undefined;
}

function tryLock(dataDir: string): DatabaseSync | undefined {
  const db = new DatabaseSync(join(dataDir, LOCK_FILE_NAME), { timeout: 0 });
  try {
    db.exec('PRAGMA locking_mode = EXCLUSIVE');
    // The transaction is never committed: the lock lives as long as the connection.
    db.exec('BEGIN EXCLUSIVE');
    db.exec('CREATE TABLE IF NOT EXISTS istanza (id INTEGER)');
    return db;
  } catch (error) {
    db.close();
    if (isBusy(error)) return undefined;
    throw error;
  }
}

function forget(path: string): void {
  try {
    rmSync(path, { force: true });
  } catch {
    // an unremovable stale file is ignored: readers verify the address with a probe anyway
  }
}

function ownedLock(dataDir: string, db: DatabaseSync): InstanceLock {
  const urlPath = join(dataDir, URL_FILE_NAME);
  forget(urlPath); // an address left by a dead owner must not be trusted
  let closed = false;
  return {
    setUrl: (url) => {
      const temp = `${urlPath}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`;
      writeFileSync(temp, url);
      renameSync(temp, urlPath);
    },
    release: () => {
      if (closed) return;
      closed = true;
      try {
        rmSync(urlPath, { force: true });
      } catch {
        // a locked URL file must not keep the OS lock: it is only a hint, the lock is the truth
      } finally {
        db.close();
      }
    },
  };
}

/** The address the running owner published, if it is a valid loopback URL. */
export function readOwnerUrl(dataDir: string): string | undefined {
  try {
    const value = readFileSync(join(dataDir, URL_FILE_NAME), 'utf8').trim();
    return isLocalUrl(value) ? value : undefined;
  } catch {
    return undefined;
  }
}
