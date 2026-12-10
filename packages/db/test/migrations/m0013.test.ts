import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { memoryDb } from '../helpers.js';

describe('migration 0013 balance-by-location index', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
  });

  afterEach(async () => {
    await handle.close();
  });

  it('indexes SALDO_STOCK(id_ubicazione)', async () => {
    const result = await sql<{ name: string }>`
      select name from pragma_index_info('ix_saldo_ubicazione')`.execute(handle.db);
    expect(result.rows).toEqual([{ name: 'id_ubicazione' }]);
  });

  it('the per-location content count uses the index', async () => {
    const plan = await sql<{ detail: string }>`
      explain query plan
      select u.id_ubicazione,
        (select count(distinct s.id_articolo) from SALDO_STOCK s
          where s.id_ubicazione = u.id_ubicazione and s.quantita != 0) as n
      from UBICAZIONE u order by u.id_ubicazione limit 100`.execute(handle.db);
    const details = plan.rows.map((r) => r.detail).join('\n');
    expect(details).toContain('ix_saldo_ubicazione');
  });
});
