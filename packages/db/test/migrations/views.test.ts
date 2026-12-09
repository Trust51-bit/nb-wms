import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type DatabaseHandle, migrateToLatest } from '../../src/index.js';
import { memoryDb } from '../helpers.js';

const FIXTURE = `
  INSERT INTO SEDE (id_sede, nome, tipo) VALUES (1, 'Centrale', 'centrale');
  INSERT INTO UTENTE (id_utente, nome, cognome, email, password_hash, id_ruolo)
    VALUES (1, 'Mario', 'Rossi', 'm@nb.it', 'h', 2);
  INSERT INTO FORNITORE (id_fornitore, ragione_sociale) VALUES (1, 'Fornitore');
  INSERT INTO ARTICOLO (id_articolo, codice, descrizione) VALUES (1, 'ART1', 'Notebook');
  INSERT INTO UBICAZIONE (id_ubicazione, id_sede, codice, descrizione, tipo)
    VALUES (1, 1, 'A-01', 'Scaffale A-01', 'stoccaggio');
  INSERT INTO SALDO_STOCK (id_articolo, id_ubicazione, stato_stock, quantita)
    VALUES (1, 1, 'disponibile', 10), (1, 1, 'controllo', 3);
  INSERT INTO RISERVA (id_articolo, id_sede, quantita, creato_da) VALUES (1, 1, 4, 1);
  INSERT INTO CARICO_INGRESSO (id_carico, codice, id_sede, id_utente_apertura) VALUES (1, 'CAR-1', 1, 1);
  INSERT INTO DOCUMENTO_INGRESSO (id_documento, tipo, ambito_emittente, numero, data_documento, id_utente_import)
    VALUES (1, 'ddt_fornitore', 'F1', '100', '2026-12-09', 1);
  INSERT INTO RIGA_DOCUMENTO_INGRESSO (id_riga, id_documento, numero_riga, id_articolo, descrizione, quantita_documento)
    VALUES (1, 1, 1, 1, 'Notebook', 5);
  INSERT INTO ALLOCAZIONE_CARICO_RIGA (id_carico, id_riga, quantita_allocata) VALUES (1, 1, 5);
  INSERT INTO EVENTO_SCANSIONE (id_evento, chiave_idempotenza, contesto, id_carico, codice_letto, esito,
    id_utente, origine, letto_il_client)
    VALUES (1, 'e1', 'ricezione', 1, 'ART1', 'automatico', 1, 'ui', '2026-12-09T10:00:00.000Z');
  INSERT INTO MOVIMENTO_STOCK (id_movimento, tipo, id_articolo, quantita, id_sede, id_ubicazione_a, stato_a,
    id_utente, origine, chiave_idempotenza)
    VALUES (1, 'INBOUND', 1, 2, 1, 1, 'controllo', 1, 'ui', 'm1');
  INSERT INTO RICEVIMENTO_RIGA (id_carico, id_riga, id_articolo, quantita, id_evento, id_movimento)
    VALUES (1, 1, 1, 2, 1, 1)
`;

describe('views', () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = memoryDb();
    await migrateToLatest(handle.db);
    for (const statement of FIXTURE.split(';')
      .map((s) => s.trim())
      .filter(Boolean)) {
      await sql.raw(statement).execute(handle.db);
    }
  });

  afterAll(async () => {
    await handle.close();
  });

  it('V_DISPONIBILITA separates physical, state and reserved quantities', async () => {
    const rows = await sql`select * from V_DISPONIBILITA`.execute(handle.db);
    expect(rows.rows).toEqual([
      {
        id_sede: 1,
        id_articolo: 1,
        fisica: 13,
        in_controllo: 3,
        bloccata: 0,
        disponibile: 10,
        riservata: 4,
        libera: 6,
      },
    ]);
  });

  it('V_AVANZAMENTO_CARICO reports received over expected', async () => {
    const rows = await sql`select * from V_AVANZAMENTO_CARICO`.execute(handle.db);
    expect(rows.rows).toEqual([{ id_carico: 1, id_documento: 1, prevista: 5, ricevuta: 2 }]);
  });
});
