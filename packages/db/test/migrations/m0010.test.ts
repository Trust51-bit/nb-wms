import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { LEDGER_IMMUTABLE_MESSAGE } from '../../src/migrations/0010_registro_immutabile.js';
import { failureCode, memoryDb } from '../helpers.js';

const BASE_ROWS = [
  `INSERT INTO SEDE (id_sede, nome, tipo) VALUES (1, 'Centrale', 'centrale')`,
  `INSERT INTO ARTICOLO (id_articolo, codice, descrizione) VALUES (1, 'ART1', 'Notebook')`,
  `INSERT INTO UBICAZIONE (id_ubicazione, id_sede, codice, descrizione, tipo)
     VALUES (1, 1, 'A-01', 'Scaffale A-01', 'stoccaggio')`,
  // id_utente 1 is the technical system user seeded by migration 0009
  `INSERT INTO MOVIMENTO_STOCK (tipo, id_articolo, quantita, id_sede, id_ubicazione_a, stato_a,
     id_utente, origine, chiave_idempotenza)
   VALUES ('INBOUND', 1, 5, 1, 1, 'controllo', 1, 'ui', 'k1')`,
];

describe('migration 0010 append-only ledger and date index', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
    for (const statement of BASE_ROWS) {
      await sql.raw(statement).execute(handle.db);
    }
  });

  afterEach(async () => {
    await handle.close();
  });

  it('R-20 the database refuses to update a movement', async () => {
    expect(await failureCode(handle, `UPDATE MOVIMENTO_STOCK SET quantita = 99`)).toBe(
      'SQLITE_CONSTRAINT_TRIGGER',
    );
    const row = await sql<{ quantita: number }>`select quantita from MOVIMENTO_STOCK`.execute(
      handle.db,
    );
    expect(row.rows[0]?.quantita).toBe(5);
  });

  it('R-20 the database refuses to delete a movement', async () => {
    expect(await failureCode(handle, `DELETE FROM MOVIMENTO_STOCK`)).toBe(
      'SQLITE_CONSTRAINT_TRIGGER',
    );
    const count = await sql<{ n: number }>`select count(*) as n from MOVIMENTO_STOCK`.execute(
      handle.db,
    );
    expect(count.rows[0]?.n).toBe(1);
  });

  it('R-20 explains the refusal in Italian', async () => {
    await expect(sql.raw(`DELETE FROM MOVIMENTO_STOCK`).execute(handle.db)).rejects.toThrow(
      LEDGER_IMMUTABLE_MESSAGE,
    );
  });

  it('R-20 still accepts new movements, including reversals', async () => {
    await sql
      .raw(
        `INSERT INTO MOVIMENTO_STOCK (tipo, id_articolo, quantita, id_sede, id_ubicazione_da, stato_da,
           id_movimento_stornato, id_utente, origine, chiave_idempotenza)
         VALUES ('OUTBOUND', 1, 5, 1, 1, 'controllo', 1, 1, 'ui', 'k2')`,
      )
      .execute(handle.db);
    const count = await sql<{ n: number }>`select count(*) as n from MOVIMENTO_STOCK`.execute(
      handle.db,
    );
    expect(count.rows[0]?.n).toBe(2);
  });

  it('uses the date index for a search by day', async () => {
    const plan = await sql<{
      detail: string;
    }>`explain query plan select count(*) from MOVIMENTO_STOCK where registrato_il >= '2027-03-15' and registrato_il < '2027-03-16'`.execute(
      handle.db,
    );
    expect(plan.rows.map((row) => row.detail).join(' ')).toContain('ix_mov_registrato');
  });
});
