import { existsSync, mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { sql } from 'kysely';
import { describe, expect, it } from 'vitest';
import { DbError, openDatabase } from '../src/index.js';
import { tempDirWithAwkwardName } from './helpers.js';

describe('openDatabase', () => {
  it('opens a file in a folder with spaces and accents and applies the pragmas', async () => {
    const file = join(tempDirWithAwkwardName(), 'nbwms.sqlite');
    const handle = openDatabase(file);
    try {
      const pragma = async (name: string) =>
        Object.values((await sql.raw(`PRAGMA ${name}`).execute(handle.db)).rows[0] as object)[0];
      expect(await pragma('foreign_keys')).toBe(1);
      expect(await pragma('journal_mode')).toBe('wal');
      expect(await pragma('busy_timeout')).toBe(5000);
      expect(existsSync(file)).toBe(true);
    } finally {
      await handle.close();
    }
  });

  it('releases the file on close so it can be renamed', async () => {
    const file = join(tempDirWithAwkwardName(), 'nbwms.sqlite');
    const handle = openDatabase(file);
    await sql`select 1`.execute(handle.db);
    await handle.close();
    expect(() => renameSync(file, `${file}.bak`)).not.toThrow();
  });

  it('opens an in-memory database', async () => {
    const handle = openDatabase(':memory:');
    const result = await sql<{ v: number }>`select 1 as v`.execute(handle.db);
    expect(result.rows[0]?.v).toBe(1);
    await handle.close();
  });

  it('rejects a file that is not a database with a DbError and releases it', () => {
    const file = join(tempDirWithAwkwardName(), 'non-un-database.sqlite');
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, 'questo non è un database SQLite, ma un file di testo abbastanza lungo');
    let error: unknown;
    try {
      openDatabase(file);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).code).toBe('SQLITE_NOTADB');
    expect(() => renameSync(file, `${file}.bak`)).not.toThrow();
  });
});
