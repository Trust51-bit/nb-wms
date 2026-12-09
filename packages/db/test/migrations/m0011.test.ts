import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { memoryDb } from '../helpers.js';

describe('migration 0011 permanent customer id', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
    await sql`insert into CLIENTE (id_cliente, tipo, ragione_sociale, telefono)
      values (6, 'privato', 'Rossi Mario', '+393334567890'),
             (7, 'privato', 'Verdi Giulia', '+393334567890')`.execute(handle.db);
  });

  afterEach(async () => {
    await handle.close();
  });

  it('refuses to delete a customer', async () => {
    await expect(sql`delete from CLIENTE where id_cliente = 6`.execute(handle.db)).rejects.toThrow(
      /CLIENTE non cancellabile/,
    );
  });

  it('refuses to change the customer id', async () => {
    await expect(
      sql`update CLIENTE set id_cliente = 99 where id_cliente = 6`.execute(handle.db),
    ).rejects.toThrow(/id_cliente non modificabile/);
  });

  it('still allows updating the other columns and sharing a phone number', async () => {
    await sql`update CLIENTE set citta = 'Prato', stato = 'disattivato' where id_cliente = 7`.execute(
      handle.db,
    );
    const rows = await sql<{ n: number }>`
      select count(*) as n from CLIENTE where telefono = '+393334567890'`.execute(handle.db);
    expect(rows.rows[0]?.n).toBe(2);
  });
});
