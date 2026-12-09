import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { SYSTEM_USER_EMAIL } from '../../src/migrations/0009_comandi_outbox_sistema.js';
import { failureCode, memoryDb } from '../helpers.js';

describe('migration 0009 command log, outbox and system user', () => {
  let handle: DatabaseHandle;

  beforeEach(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
  });

  afterEach(async () => {
    await handle.close();
  });

  async function columns(table: string): Promise<string[]> {
    const result = await sql<{
      name: string;
    }>`select name from pragma_table_info(${table})`.execute(handle.db);
    return result.rows.map((row) => row.name);
  }

  it('creates COMANDO_ESEGUITO with its columns', async () => {
    expect(await columns('COMANDO_ESEGUITO')).toEqual([
      'chiave_idempotenza',
      'comando',
      'impronta_input',
      'esito',
      'id_utente',
      'creato_il',
    ]);
  });

  it('adds the delivery columns and index to OUTBOX_EVENTO', async () => {
    const cols = await columns('OUTBOX_EVENTO');
    expect(cols).toEqual(expect.arrayContaining(['destinazione', 'ultimo_errore', 'inviato_il']));
    const index = await sql`select name from sqlite_master where name = 'ix_outbox_stato'`.execute(
      handle.db,
    );
    expect(index.rows).toHaveLength(1);
  });

  it('defaults the outbox destination to crm', async () => {
    await sql`insert into OUTBOX_EVENTO (tipo, payload) values ('x', '{}')`.execute(handle.db);
    const row = await sql<{ destinazione: string }>`select destinazione from OUTBOX_EVENTO`.execute(
      handle.db,
    );
    expect(row.rows[0]?.destinazione).toBe('crm');
  });

  it('seeds the three new anomaly types for 20 in total', async () => {
    const rows = await sql<{
      codice: string;
      blocca_chiusura_carico: number;
      richiede_autorizzazione: number;
    }>`select codice, blocca_chiusura_carico, richiede_autorizzazione from TIPO_ANOMALIA
       where codice in ('SALDO_DIVERGENTE','AVVISO_CRM_NON_CONSEGNATO','RISERVA_SCOPERTA')
       order by codice`.execute(handle.db);
    expect(rows.rows).toEqual([
      {
        codice: 'AVVISO_CRM_NON_CONSEGNATO',
        blocca_chiusura_carico: 0,
        richiede_autorizzazione: 0,
      },
      { codice: 'RISERVA_SCOPERTA', blocca_chiusura_carico: 0, richiede_autorizzazione: 0 },
      { codice: 'SALDO_DIVERGENTE', blocca_chiusura_carico: 0, richiede_autorizzazione: 1 },
    ]);
    const total = await sql<{ n: number }>`select count(*) as n from TIPO_ANOMALIA`.execute(
      handle.db,
    );
    expect(total.rows[0]?.n).toBe(20);
  });

  it('seeds the technical system user as an active administrator', async () => {
    const rows = await sql<{ codice: string; attivo: number; password_hash: string }>`
      select r.codice, u.attivo, u.password_hash from UTENTE u
      join RUOLO r on r.id_ruolo = u.id_ruolo where u.email = ${SYSTEM_USER_EMAIL}`.execute(
      handle.db,
    );
    expect(rows.rows).toEqual([{ codice: 'amministratore', attivo: 1, password_hash: '!' }]);
  });

  it('rejects a non-JSON esito', async () => {
    const user = await sql<{ id_utente: number }>`
      select id_utente from UTENTE where email = ${SYSTEM_USER_EMAIL}`.execute(handle.db);
    const id = user.rows[0]?.id_utente;
    const code = await failureCode(
      handle,
      `insert into COMANDO_ESEGUITO (chiave_idempotenza, comando, impronta_input, esito, id_utente)
       values ('k', 'MoveStock', 'h', 'not json', ${id})`,
    );
    expect(code).toBe('SQLITE_CONSTRAINT_CHECK');
  });
});
