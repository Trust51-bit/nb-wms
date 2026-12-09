import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { failureCode, listObjects, memoryDb } from '../helpers.js';

const MASTER_DATA_TABLES = [
  'ARTICOLO',
  'CLIENTE',
  'CORRIERE',
  'FORNITORE',
  'ORDINE_CLIENTE',
  'ORDINE_FORNITORE',
  'RIGA_ORDINE',
  'RIGA_ORDINE_FORNITORE',
  'RUOLO',
  'SEDE',
  'UTENTE',
];

describe('migration 0001 anagrafiche', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
    await sql`insert into SEDE (id_sede, nome, tipo) values (1, 'Centrale', 'centrale')`.execute(
      handle.db,
    );
  });

  afterEach(async () => {
    await handle.close();
  });

  it('creates the master data tables', async () => {
    const tables = await listObjects(handle, 'table');
    expect(tables).toEqual(expect.arrayContaining(MASTER_DATA_TABLES));
  });

  it('seeds the four roles of CONTEXT §5.6', async () => {
    const roles = await sql<{ codice: string }>`select codice from RUOLO order by codice`.execute(
      handle.db,
    );
    expect(roles.rows.map((r) => r.codice)).toEqual([
      'amministratore',
      'consultazione',
      'logistica',
      'tecnico_magazzino',
    ]);
  });

  it('rejects a duplicate user email', async () => {
    const insert = (id: number) =>
      `insert into UTENTE (id_utente, nome, cognome, email, password_hash, id_ruolo)
       values (${id}, 'A', 'B', 'a@nb.it', 'h', (select id_ruolo from RUOLO limit 1))`;
    expect(await failureCode(handle, insert(10))).toBe('OK');
    expect(await failureCode(handle, insert(11))).toBe('SQLITE_CONSTRAINT_UNIQUE');
  });

  it('rejects an unknown site type', async () => {
    expect(
      await failureCode(handle, "insert into SEDE (nome, tipo) values ('X', 'magazzino')"),
    ).toBe('SQLITE_CONSTRAINT_CHECK');
  });

  it('rejects a user with a missing role', async () => {
    expect(
      await failureCode(
        handle,
        "insert into UTENTE (nome, cognome, email, password_hash, id_ruolo) values ('A','B','x@nb.it','h',999)",
      ),
    ).toBe('SQLITE_CONSTRAINT_FOREIGNKEY');
  });

  it('accepts an incomplete CRM customer (WMS must not reject CRM data)', async () => {
    expect(
      await failureCode(
        handle,
        "insert into CLIENTE (tipo, ragione_sociale) values ('azienda', 'Rossi Srl')",
      ),
    ).toBe('OK');
  });

  it('accepts a customer order without a quote', async () => {
    await sql`insert into CLIENTE (id_cliente, tipo, ragione_sociale) values (1, 'azienda', 'R')`.execute(
      handle.db,
    );
    expect(
      await failureCode(
        handle,
        "insert into ORDINE_CLIENTE (codice, id_cliente, id_sede_lavoro) values ('OC-1', 1, 1)",
      ),
    ).toBe('OK');
  });

  it('is idempotent: a second run applies nothing', async () => {
    const again = await migrateToLatest(handle.db);
    expect(again.applied).toEqual([]);
  });
});
