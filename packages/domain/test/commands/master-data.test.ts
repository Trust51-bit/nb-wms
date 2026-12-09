import { SYSTEM_USER_EMAIL } from '@nbwms/db';
import type { Actor } from '@nbwms/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Reserve, UpsertMasterData } from '../../src/index.js';
import { createFixture, createUnit, type Fixture, seedStock } from '../fixtures.js';
import { failure, run } from './helpers.js';

describe('UpsertMasterData', () => {
  let fx: Fixture;
  let crm: Actor;

  beforeEach(async () => {
    fx = await createFixture();
    const system = await fx.db
      .selectFrom('UTENTE')
      .select('id_utente')
      .where('email', '=', SYSTEM_USER_EMAIL)
      .executeTakeFirstOrThrow();
    const token = await fx.db
      .insertInto('TOKEN_ACCESSO')
      .values({
        nome: 'crm',
        tipo: 'integrazione',
        hash_token: 'hash-crm',
        ambiti: '["wms:anagrafiche"]',
        id_utente_tecnico: system.id_utente,
        creato_da: system.id_utente,
      })
      .returning('id_token')
      .executeTakeFirstOrThrow();
    crm = {
      kind: 'integrazione',
      userId: system.id_utente,
      tokenId: token.id_token,
      scopes: ['wms:anagrafiche'],
    };
  });

  afterEach(async () => {
    await fx.handle.close();
  });

  const upsert = (tipo: string, id: number, dati: Record<string, unknown>) =>
    run(fx, crm, UpsertMasterData, { tipo, id, dati });

  const customer = (id = 500) =>
    upsert('clienti', id, { tipo: 'azienda', ragione_sociale: 'Acme Srl' });

  const customerOrder = (righe: unknown[], extra: Record<string, unknown> = {}) =>
    upsert('ordini-clienti', 700, {
      codice: 'oc-700',
      id_cliente: 500,
      id_sede_lavoro: fx.siteId,
      righe,
      ...extra,
    });

  const lines = async (idOrdine: number) =>
    fx.db
      .selectFrom('RIGA_ORDINE')
      .select(['id_riga_ordine', 'quantita'])
      .where('id_ordine', '=', idOrdine)
      .orderBy('id_riga_ordine')
      .execute();

  it('creates then updates a record with the CRM id', async () => {
    const created = await upsert('fornitori', 42, { ragione_sociale: 'Forn A' });
    const updated = await upsert('fornitori', 42, {
      ragione_sociale: 'Forn B',
      referente: 'Rossi',
    });

    expect(created).toEqual({ creato: true });
    expect(updated).toEqual({ creato: false });
    const row = await fx.db
      .selectFrom('FORNITORE')
      .selectAll()
      .where('id_fornitore', '=', 42)
      .executeTakeFirstOrThrow();
    expect(row).toMatchObject({ ragione_sociale: 'Forn B', referente: 'Rossi', attivo: 1 });
  });

  it('normalizes codes and stores the WMS extension of an article', async () => {
    await upsert('articoli', 90, {
      codice: ' vite-m6 ',
      descrizione: 'Vite M6',
      ean: ' 123abc ',
      wms: { gestione: 'seriale', unita_misura: 'PZ' },
    });
    await upsert('articoli', 90, {
      codice: 'VITE-M6',
      descrizione: 'Vite M6 zinc',
      wms: { peso_kg: 0.2 },
    });

    const article = await fx.db
      .selectFrom('ARTICOLO')
      .selectAll()
      .where('id_articolo', '=', 90)
      .executeTakeFirstOrThrow();
    const wms = await fx.db
      .selectFrom('ARTICOLO_WMS')
      .selectAll()
      .where('id_articolo', '=', 90)
      .executeTakeFirstOrThrow();
    expect(article).toMatchObject({
      codice: 'VITE-M6',
      ean: '123ABC',
      descrizione: 'Vite M6 zinc',
    });
    expect(wms).toMatchObject({ gestione: 'seriale', peso_kg: 0.2 });
  });

  it('deactivates through the record own active column', async () => {
    await upsert('corrieri', 5, { codice: 'brt', nome: 'BRT' });
    await upsert('corrieri', 5, { codice: 'BRT', nome: 'BRT', attivo: 0 });
    await customer();
    await upsert('clienti', 500, {
      tipo: 'azienda',
      ragione_sociale: 'Acme Srl',
      stato: 'disattivato',
    });

    const courier = await fx.db.selectFrom('CORRIERE').selectAll().executeTakeFirstOrThrow();
    const client = await fx.db.selectFrom('CLIENTE').selectAll().executeTakeFirstOrThrow();
    expect(courier).toMatchObject({ codice: 'BRT', attivo: 0 });
    expect(client.stato).toBe('disattivato');
  });

  it('rejects an order sent before its customer with RIFERIMENTO_MANCANTE', async () => {
    const error = await failure(customerOrder([]));

    expect(error.code).toBe('RIFERIMENTO_MANCANTE');
    expect(error.fields).toHaveProperty('id_cliente');
    const orders = await fx.db.selectFrom('ORDINE_CLIENTE').selectAll().execute();
    expect(orders).toHaveLength(0);
  });

  it('rejects a line with an unknown article', async () => {
    await customer();

    const error = await failure(
      customerOrder([{ id: 1, id_articolo: 9999, descrizione: 'x', quantita: 1 }]),
    );

    expect(error.code).toBe('RIFERIMENTO_MANCANTE');
    expect(error.fields).toHaveProperty('righe.0.id_articolo');
  });

  it('replaces order lines in bulk', async () => {
    await customer();
    const bulk = fx.articles.bulk;
    await customerOrder([
      { id: 1, id_articolo: bulk, descrizione: 'a', quantita: 2 },
      { id: 2, id_articolo: bulk, descrizione: 'b', quantita: 3 },
    ]);

    const result = await customerOrder([
      { id: 2, id_articolo: bulk, descrizione: 'b', quantita: 5 },
      { id: 3, id_articolo: bulk, descrizione: 'c', quantita: 1 },
    ]);

    expect(result).toEqual({ creato: false });
    expect(await lines(700)).toEqual([
      { id_riga_ordine: 2, quantita: 5 },
      { id_riga_ordine: 3, quantita: 1 },
    ]);
  });

  it('keeps a line used by an active reservation: RIGHE_IN_USO', async () => {
    await customer();
    const bulk = fx.articles.bulk;
    const base = { id_articolo: bulk, descrizione: 'a' };
    await customerOrder([{ id: 1, ...base, quantita: 4 }]);
    await seedStock(fx, {
      idArticolo: bulk,
      idUbicazione: fx.locations.shelfA,
      stato: 'disponibile',
      quantita: 10,
    });
    await run(fx, fx.actor, Reserve, {
      id_articolo: bulk,
      id_sede: fx.siteId,
      quantita: 3,
      id_ordine_cliente: 700,
    });

    const removed = await failure(customerOrder([]));
    const reduced = await failure(customerOrder([{ id: 1, ...base, quantita: 2 }]));
    const kept = await customerOrder([{ id: 1, ...base, quantita: 3 }]);

    expect(removed.code).toBe('RIGHE_IN_USO');
    expect(reduced.code).toBe('RIGHE_IN_USO');
    expect(kept).toEqual({ creato: false });
    expect(await lines(700)).toEqual([{ id_riga_ordine: 1, quantita: 3 }]);
  });

  it('replaces supplier order lines', async () => {
    await upsert('fornitori', 42, { ragione_sociale: 'Forn A' });
    const base = { codice: 'of-1', id_fornitore: 42, id_sede_consegna: fx.siteId };
    const bulk = fx.articles.bulk;
    await upsert('ordini-fornitori', 800, {
      ...base,
      righe: [{ id: 1, id_articolo: bulk, quantita: 10, prezzo_acquisto: 1.5 }],
    });

    await upsert('ordini-fornitori', 800, {
      ...base,
      stato: 'annullato',
      righe: [{ id: 2, id_articolo: bulk, quantita: 4 }],
    });

    const rows = await fx.db.selectFrom('RIGA_ORDINE_FORNITORE').selectAll().execute();
    const order = await fx.db.selectFrom('ORDINE_FORNITORE').selectAll().executeTakeFirstOrThrow();
    expect(rows.map((r) => r.id_riga_of)).toEqual([2]);
    expect(order).toMatchObject({ codice: 'OF-1', stato: 'annullato' });
  });

  it('refuses to delete a supplier line referenced by an inbound document: RIGHE_IN_USO', async () => {
    await upsert('fornitori', 42, { ragione_sociale: 'Forn A' });
    const base = { codice: 'of-2', id_fornitore: 42, id_sede_consegna: fx.siteId };
    const bulk = fx.articles.bulk;
    await upsert('ordini-fornitori', 800, {
      ...base,
      righe: [{ id: 1, id_articolo: bulk, quantita: 10 }],
    });
    fx.handle.raw.exec(`PRAGMA foreign_keys = OFF;
      INSERT INTO RIGA_DOCUMENTO_INGRESSO
        (id_documento, numero_riga, id_articolo, descrizione, quantita_documento, id_riga_ordine_fornitore)
      VALUES (999, 1, ${bulk}, 'x', 10, 1);
      PRAGMA foreign_keys = ON;`);

    const error = await failure(upsert('ordini-fornitori', 800, { ...base, righe: [] }));

    expect(error.code).toBe('RIGHE_IN_USO');
    const rows = await fx.db.selectFrom('RIGA_ORDINE_FORNITORE').selectAll().execute();
    expect(rows).toHaveLength(1);
  });

  describe('serial management of articles', () => {
    const gestioneOf = async (id: number) =>
      (
        await fx.db
          .selectFrom('ARTICOLO_WMS')
          .select('gestione')
          .where('id_articolo', '=', id)
          .executeTakeFirst()
      )?.gestione;
    const article = (extra: Record<string, unknown>) =>
      upsert('articoli', 95, { codice: 'SN-1', descrizione: 'Notebook', ...extra });

    it('derives seriale from serializzato when no wms is sent', async () => {
      await article({ serializzato: 1 });

      expect(await gestioneOf(95)).toBe('seriale');
    });

    it('derives seriale from serializzato when wms has no gestione', async () => {
      await article({ serializzato: 1, wms: {} });

      expect(await gestioneOf(95)).toBe('seriale');
    });

    it('always creates the WMS extension, quantita by default', async () => {
      await article({});

      expect(await gestioneOf(95)).toBe('quantita');
    });

    it('rejects gestione and serializzato that disagree', async () => {
      const error = await failure(article({ serializzato: 1, wms: { gestione: 'quantita' } }));

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(error.fields).toHaveProperty(['wms.gestione']);
    });

    it('refuses to change gestione while the article has stock', async () => {
      await seedStock(fx, {
        idArticolo: fx.articles.bulk,
        idUbicazione: fx.locations.shelfA,
        stato: 'disponibile',
        quantita: 2,
      });
      const bulk = { codice: 'VITI-M4', descrizione: 'Viti' };

      const viaGestione = await failure(
        upsert('articoli', fx.articles.bulk, { ...bulk, wms: { gestione: 'seriale' } }),
      );
      const viaFlag = await failure(
        upsert('articoli', fx.articles.bulk, { ...bulk, serializzato: 1 }),
      );

      expect(viaGestione.fields).toHaveProperty(['wms.gestione']);
      expect(viaFlag.fields).toHaveProperty(['wms.gestione']);
      expect(await gestioneOf(fx.articles.bulk)).toBe('quantita');
    });

    it('refuses to change gestione while the article has units, allows an unchanged value', async () => {
      await createUnit(fx.db, fx.articles.serial);
      const serial = { codice: 'NB-PC-01', descrizione: 'PC' };

      const error = await failure(
        upsert('articoli', fx.articles.serial, { ...serial, wms: { gestione: 'quantita' } }),
      );
      const same = await upsert('articoli', fx.articles.serial, {
        ...serial,
        wms: { gestione: 'seriale' },
      });

      expect(error.code).toBe('ERRORE_VALIDAZIONE');
      expect(same).toEqual({ creato: false });
    });
  });

  it('rejects unknown keys with a field message', async () => {
    const error = await failure(upsert('sedi', 3, { nome: 'X', tipo: 'locale', indirizo: 'via' }));

    expect(error.code).toBe('ERRORE_VALIDAZIONE');
    expect(error.fields).toHaveProperty('dati');
  });

  it('audits with actor integrazione and enqueues no event', async () => {
    await upsert('sedi', 77, { nome: 'Magazzino Nord', tipo: 'locale' });

    const audit = await fx.db
      .selectFrom('AUDIT_EVENTO')
      .selectAll()
      .where('azione', '=', 'UpsertMasterData')
      .executeTakeFirstOrThrow();
    const events = await fx.db.selectFrom('OUTBOX_EVENTO').selectAll().execute();
    expect(audit).toMatchObject({ attore_tipo: 'integrazione', entita: 'SEDE', id_entita: 77 });
    expect(events).toHaveLength(0);
  });

  it('refuses a token without the anagrafiche scope', async () => {
    const stock: Actor = { ...crm, tokenId: 2, scopes: ['wms:stock'] };

    const error = await failure(
      run(fx, stock, UpsertMasterData, {
        tipo: 'sedi',
        id: 1,
        dati: { nome: 'X', tipo: 'locale' },
      }),
    );

    expect(error.code).toBe('NON_AUTORIZZATO');
  });
});
