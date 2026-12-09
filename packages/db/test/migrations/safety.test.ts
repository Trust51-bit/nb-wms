import { type Kysely, sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type DatabaseHandle,
  MigrationError,
  migrateToLatest,
  migrations,
} from '../../src/index.js';
import { listObjects, memoryDb } from '../helpers.js';

describe('migration safety', () => {
  let handle: DatabaseHandle;

  beforeEach(() => {
    handle = memoryDb();
  });

  afterEach(async () => {
    await handle.close();
  });

  it('leaves the database untouched when a migration fails halfway', async () => {
    const failing = {
      '0001_ok': {
        // biome-ignore lint/suspicious/noExplicitAny: test migration
        up: async (db: Kysely<any>) => {
          await sql`create table PRIMA (id integer)`.execute(db);
        },
      },
      '0002_broken': {
        // biome-ignore lint/suspicious/noExplicitAny: test migration
        up: async (db: Kysely<any>) => {
          await sql`create table SECONDA (id integer)`.execute(db);
          await sql`this is not sql`.execute(db);
        },
      },
    };
    await expect(migrateToLatest(handle.db, failing)).rejects.toThrow(MigrationError);
    expect(await listObjects(handle, 'table')).toEqual([]);
    const executed = await sql`select name from kysely_migration`
      .execute(handle.db)
      .then((r) => r.rows)
      .catch(() => []);
    expect(executed).toEqual([]);
  });

  it('refuses a database created by a newer version', async () => {
    await migrateToLatest(handle.db);
    await sql`insert into kysely_migration (name, timestamp) values ('9999_futura', '2027-01-01')`.execute(
      handle.db,
    );
    const before = await listObjects(handle, 'table');
    const error = await migrateToLatest(handle.db, migrations).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(MigrationError);
    expect((error as Error).message).toContain(
      'Il database è stato creato da una versione più recente di NB WMS',
    );
    expect(await listObjects(handle, 'table')).toEqual(before);
  });
});
