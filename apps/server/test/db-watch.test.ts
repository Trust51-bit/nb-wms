import { mkdtempSync, renameSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { DatabaseLostError, watchDatabaseFile } from '../src/db-watch.js';

let dir: string;
let file: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-watch-'));
  file = join(dir, 'nbwms.sqlite');
  writeFileSync(file, 'db');
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('watchDatabaseFile (attack-3 I-2)', () => {
  it('I-2 stays quiet while the file is the one that was opened', () => {
    const onLost = vi.fn();
    const watch = watchDatabaseFile(file, onLost, { intervalMs: 0 });
    expect(() => watch.assertIntact()).not.toThrow();
    expect(onLost).not.toHaveBeenCalled();
    watch.stop();
  });

  it('I-2 detects a deleted file before a request and reports it once', () => {
    const onLost = vi.fn();
    const watch = watchDatabaseFile(file, onLost, { intervalMs: 0 });
    unlinkSync(file);
    expect(() => watch.assertIntact()).toThrow(DatabaseLostError);
    expect(() => watch.assertIntact()).toThrow(DatabaseLostError);
    expect(onLost).toHaveBeenCalledTimes(1);
    expect(onLost.mock.calls[0]?.[0]).toContain(file);
    watch.stop();
  });

  it('I-2 detects a file replaced by another one (different inode)', () => {
    const onLost = vi.fn();
    const watch = watchDatabaseFile(file, onLost, { intervalMs: 0 });
    const other = join(dir, 'other.sqlite');
    writeFileSync(other, 'another db');
    renameSync(other, file);
    expect(() => watch.assertIntact()).toThrow(DatabaseLostError);
    expect(onLost).toHaveBeenCalledTimes(1);
    watch.stop();
  });

  it('I-2 notices the loss on its own through the periodic check', async () => {
    const onLost = vi.fn();
    const watch = watchDatabaseFile(file, onLost, { intervalMs: 20 });
    unlinkSync(file);
    await vi.waitFor(() => expect(onLost).toHaveBeenCalledTimes(1), { timeout: 2_000 });
    watch.stop();
  });
});

describe('app guard (attack-3 I-2)', () => {
  it('I-2 answers 503 in the usual envelope while the database file is lost, never 200', async () => {
    const handle = openDatabase(':memory:');
    await migrateToLatest(handle.db);
    const app = buildApp({
      db: handle.db,
      config: loadConfig(undefined, {}),
      assertDatabaseIntact: () => {
        throw new DatabaseLostError('perso');
      },
    });
    try {
      for (const method of ['GET', 'POST'] as const) {
        const response = await app.inject({ method, url: '/api/v1/giacenze' });
        expect(response.statusCode).toBe(503);
        const body = response.json<{ ok: boolean; errore: { messaggio: string } }>();
        expect(body.ok).toBe(false);
        expect(body.errore.messaggio).toMatch(/database/i);
      }
    } finally {
      await app.close();
      await handle.close();
    }
  });
});
