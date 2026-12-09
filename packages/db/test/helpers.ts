import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { sql } from 'kysely';
import { type DatabaseHandle, openDatabase } from '../src/index.js';

/** Creates a fresh temp directory whose name contains spaces and accented letters. */
export function tempDirWithAwkwardName(): string {
  const base = mkdtempSync(join(tmpdir(), 'nbwms-'));
  return join(base, 'NB WMS', 'Società àè');
}

/** Opens a fresh in-memory database. */
export function memoryDb(): DatabaseHandle {
  return openDatabase(':memory:');
}

/** Lists user tables or views (excluding SQLite and Kysely internals). */
export async function listObjects(
  handle: DatabaseHandle,
  type: 'table' | 'view',
): Promise<string[]> {
  const result = await sql<{ name: string }>`
    select name from sqlite_master
    where type = ${type} and name not like 'sqlite_%' and name not like 'kysely_%'
    order by name`.execute(handle.db);
  return result.rows.map((row) => row.name);
}

/** Runs a raw statement and returns the DbError code it fails with (or 'OK'). */
export async function failureCode(handle: DatabaseHandle, statement: string): Promise<string> {
  try {
    await sql.raw(statement).execute(handle.db);
    return 'OK';
  } catch (error) {
    return (error as { code?: string }).code ?? 'UNKNOWN';
  }
}
