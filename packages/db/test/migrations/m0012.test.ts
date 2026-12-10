import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { memoryDb } from '../helpers.js';

describe('migration 0012 reversal lookup index', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
  });

  afterEach(async () => {
    await handle.close();
  });

  it('indexes MOVIMENTO_STOCK(id_movimento_stornato)', async () => {
    const result = await sql<{ name: string }>`
      select name from pragma_index_info('ix_mov_stornato')`.execute(handle.db);
    expect(result.rows).toEqual([{ name: 'id_movimento_stornato' }]);
  });

  it('the reversal join uses the index instead of an automatic one', async () => {
    const plan = await sql<{ detail: string }>`
      explain query plan
      select m.id_movimento, storno.id_movimento as stornato_da
      from MOVIMENTO_STOCK m
      left join MOVIMENTO_STOCK storno on storno.id_movimento_stornato = m.id_movimento
      order by m.id_movimento desc limit 50`.execute(handle.db);
    const details = plan.rows.map((r) => r.detail).join('\n');
    expect(details).toContain('ix_mov_stornato');
    expect(details).not.toContain('AUTOMATIC');
  });
});
