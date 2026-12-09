import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type DatabaseHandle,
  EXPECTED_TABLES,
  EXPECTED_VIEWS,
  migrateToLatest,
} from '../../src/index.js';
import { failureCode, listObjects, memoryDb } from '../helpers.js';

/** Minimal rows that most v3 tables reference. */
const BASE_ROWS = `
  INSERT INTO SEDE (id_sede, nome, tipo) VALUES (1, 'Centrale', 'centrale');
  INSERT INTO UTENTE (id_utente, nome, cognome, email, password_hash, id_ruolo)
    VALUES (1, 'Mario', 'Rossi', 'm@nb.it', 'h', 2);
  INSERT INTO ARTICOLO (id_articolo, codice, descrizione) VALUES (1, 'ART1', 'Notebook');
  INSERT INTO UBICAZIONE (id_ubicazione, id_sede, codice, descrizione, tipo)
    VALUES (1, 1, 'A-01', 'Scaffale A-01', 'stoccaggio');
`;

async function runAll(handle: DatabaseHandle, statements: string): Promise<void> {
  for (const statement of statements
    .split(';')
    .map((s) => s.trim())
    .filter(Boolean)) {
    await sql.raw(statement).execute(handle.db);
  }
}

function movement(key: string, tipo = 'INBOUND', quantita = 1): string {
  return `INSERT INTO MOVIMENTO_STOCK (tipo, id_articolo, quantita, id_sede, id_ubicazione_a, stato_a,
            id_utente, origine, chiave_idempotenza)
          VALUES ('${tipo}', 1, ${quantita}, 1, 1, 'controllo', 1, 'ui', '${key}')`;
}

describe('migrations 0002-0008 unified model v3', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
    await runAll(handle, BASE_ROWS);
  });

  afterEach(async () => {
    await handle.close();
  });

  it('creates exactly the expected tables and views', async () => {
    expect(await listObjects(handle, 'table')).toEqual([...EXPECTED_TABLES].sort());
    expect(await listObjects(handle, 'view')).toEqual([...EXPECTED_VIEWS].sort());
  });

  it('has no dangling foreign keys after the base data', async () => {
    const result = await sql`PRAGMA foreign_key_check`.execute(handle.db);
    expect(result.rows).toEqual([]);
  });

  it('seeds 5 block reasons, 17 anomaly types and 7 settings with modulo.resi off', async () => {
    const count = async (table: string) =>
      (await sql<{ n: number }>`select count(*) as n from ${sql.table(table)}`.execute(handle.db))
        .rows[0]?.n;
    expect(await count('MOTIVO_BLOCCO')).toBe(5);
    expect(await count('TIPO_ANOMALIA')).toBe(17);
    expect(await count('IMPOSTAZIONE')).toBe(7);
    const resi = await sql<{ valore: string }>`
      select valore from IMPOSTAZIONE where chiave = 'modulo.resi'`.execute(handle.db);
    expect(resi.rows[0]?.valore).toBe('false');
  });

  it('C-01 rejects a non-generic movement type', async () => {
    expect(await failureCode(handle, movement('k1', 'RESO'))).toBe('SQLITE_CONSTRAINT_CHECK');
  });

  it('rejects a movement with zero quantity', async () => {
    expect(await failureCode(handle, movement('k1', 'INBOUND', 0))).toBe('SQLITE_CONSTRAINT_CHECK');
  });

  it('R-36 rejects a duplicate idempotency key on movements', async () => {
    expect(await failureCode(handle, movement('same'))).toBe('OK');
    expect(await failureCode(handle, movement('same'))).toBe('SQLITE_CONSTRAINT_UNIQUE');
  });

  it('R-21 rejects a negative balance', async () => {
    expect(
      await failureCode(
        handle,
        `INSERT INTO SALDO_STOCK (id_articolo, id_ubicazione, stato_stock, quantita)
         VALUES (1, 1, 'disponibile', -1)`,
      ),
    ).toBe('SQLITE_CONSTRAINT_CHECK');
  });

  it('§14.5 allows the same code in different scopes but not twice for one article and scope', async () => {
    const code = (ambito: number) =>
      `INSERT INTO CODICE_ARTICOLO (id_articolo, tipo, codice, ambito)
       VALUES (1, 'fornitore', 'X-100', ${ambito})`;
    expect(await failureCode(handle, code(1))).toBe('OK');
    expect(await failureCode(handle, code(2))).toBe('OK');
    expect(await failureCode(handle, code(1))).toBe('SQLITE_CONSTRAINT_UNIQUE');
  });

  it('§14.1 lets the same product unit appear in two handling units (return)', async () => {
    await runAll(
      handle,
      `INSERT INTO UNITA_PRODOTTO (id_unita_prodotto, id_articolo, barcode_interno)
         VALUES (1, 1, 'NB0000001');
       INSERT INTO UNITA_LOGISTICA (id_ul, codice_interno, direzione, creato_da)
         VALUES (1, 'UL-1', 'ingresso', 1), (2, 'UL-2', 'ingresso', 1);
       INSERT INTO UNITA_LOGISTICA_CONTENUTO (id_ul, id_articolo, id_unita_prodotto)
         VALUES (1, 1, 1)`,
    );
    expect(
      await failureCode(
        handle,
        `INSERT INTO UNITA_LOGISTICA_CONTENUTO (id_ul, id_articolo, id_unita_prodotto)
         VALUES (2, 1, 1)`,
      ),
    ).toBe('OK');
  });

  it('rejects invalid JSON in a JSON column', async () => {
    expect(
      await failureCode(
        handle,
        "INSERT INTO DISPOSITIVO (nome, tipo, profilo_scanner) VALUES ('T1', 'tablet', '{oops')",
      ),
    ).toBe('SQLITE_CONSTRAINT_CHECK');
  });
});
