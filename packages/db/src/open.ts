import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Kysely } from 'kysely';
import { NodeSqliteDialect } from './dialect.js';
import type { DB } from './schema.generated.js';

const BUSY_TIMEOUT_MS = 5000;
const IN_MEMORY = ':memory:';

export interface DatabaseHandle {
  readonly db: Kysely<DB>;
  readonly raw: DatabaseSync;
  close(): Promise<void>;
}

/** Opens (creating if needed) the SQLite database with the pragmas the engine relies on. */
export function openDatabase(path: string): DatabaseHandle {
  if (path !== IN_MEMORY) {
    mkdirSync(dirname(path), { recursive: true });
  }
  const raw = new DatabaseSync(path, { enableForeignKeyConstraints: true });
  raw.exec(`PRAGMA busy_timeout = ${BUSY_TIMEOUT_MS}; PRAGMA synchronous = NORMAL;`);
  if (path !== IN_MEMORY) {
    raw.exec('PRAGMA journal_mode = WAL;');
  }
  const db = new Kysely<DB>({ dialect: new NodeSqliteDialect({ database: raw }) });
  return { db, raw, close: () => db.destroy() };
}
