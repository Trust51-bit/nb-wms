import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { memoryDb } from '../helpers.js';

describe('migration 0010 outbox first-failure timestamp', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
  });

  afterEach(async () => {
    await handle.close();
  });

  it('adds a nullable primo_fallimento_il column to OUTBOX_EVENTO', async () => {
    const result = await sql<{ name: string; notnull: number }>`
      select name, "notnull" from pragma_table_info('OUTBOX_EVENTO')
      where name = 'primo_fallimento_il'`.execute(handle.db);
    expect(result.rows).toEqual([{ name: 'primo_fallimento_il', notnull: 0 }]);
    await sql`insert into OUTBOX_EVENTO (tipo, payload) values ('x', '{}')`.execute(handle.db);
    const row = await sql<{
      primo_fallimento_il: string | null;
    }>`select primo_fallimento_il from OUTBOX_EVENTO`.execute(handle.db);
    expect(row.rows[0]?.primo_fallimento_il).toBeNull();
  });
});
