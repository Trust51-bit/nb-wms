import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { createSession, sessionCookieName } from '../src/sessions.js';
import { bearer, createTestContext, seedStock, type TestContext, tokenWith } from './helpers.js';

let ctx: TestContext;
let reader: string;
let admin: string;

beforeEach(async () => {
  ctx = await createTestContext();
  reader = (await tokenWith(ctx.db, ['wms:read'])).token;
  admin = (await tokenWith(ctx.db, ['wms:read', 'wms:admin'])).token;
});

afterEach(async () => {
  await ctx.close();
});

const get = (url: string, token = reader) =>
  ctx.app.inject({ method: 'GET', url, headers: bearer(token) });

async function cookieFor(role: string): Promise<string> {
  const ruolo = await ctx.db
    .selectFrom('RUOLO')
    .select('id_ruolo')
    .where('codice', '=', role)
    .executeTakeFirstOrThrow();
  const user = await ctx.db
    .insertInto('UTENTE')
    .values({
      nome: 'Prova',
      cognome: role,
      email: `${role}@prova.it`,
      password_hash: '!',
      id_ruolo: ruolo.id_ruolo,
    })
    .returning('id_utente')
    .executeTakeFirstOrThrow();
  const { token } = await createSession(ctx.db, user.id_utente);
  return `${sessionCookieName(ctx.config.port)}=${token}`;
}

async function addCustomer(id: number, ragione: string) {
  await ctx.db
    .insertInto('CLIENTE')
    .values({ id_cliente: id, tipo: 'azienda', ragione_sociale: ragione })
    .execute();
}

describe('dashboard', () => {
  it('dashboard counts match giacenze', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 4);
    await ctx.db
      .insertInto('RISERVA')
      .values({
        id_articolo: ctx.articleId,
        id_sede: ctx.siteId,
        quantita: 3,
        creato_da: 1,
      })
      .execute();
    const res = await get('/api/v1/cruscotto');
    expect(res.statusCode).toBe(200);
    const d = res.json().dati;
    expect(d).toMatchObject({
      articoli_a_stock: 2,
      pezzi_disponibili: 14,
      pezzi_riservati: 3,
      pezzi_bloccati: 0,
      pezzi_in_controllo: 0,
      anomalie_aperte: 0,
      avvisi_crm_in_errore: 0,
    });
    expect(d.ultimi_movimenti).toHaveLength(2);
    expect(d.ultimi_movimenti[0].id_movimento).toBeGreaterThan(d.ultimi_movimenti[1].id_movimento);
  });

  it('riserve_scoperte lists negative libera', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 2);
    await ctx.db
      .insertInto('RISERVA')
      .values({ id_articolo: ctx.articleId, id_sede: ctx.siteId, quantita: 5, creato_da: 1 })
      .execute();
    const d = (await get('/api/v1/cruscotto')).json().dati;
    expect(d.riserve_scoperte).toEqual([
      {
        id_articolo: ctx.articleId,
        codice: 'VITI-M4',
        descrizione: 'VITI-M4',
        id_sede: ctx.siteId,
        libera: -3,
        sede_nome: 'Centrale',
      },
    ]);
  });
});

describe('dashboard CRM link flag', () => {
  it('crm_collegato is false without a webhook URL and true with one', async () => {
    const without = (await get('/api/v1/cruscotto')).json().dati;
    const config = loadConfig(undefined, {
      NBWMS_CRM_WEBHOOK_URL: 'https://crm.example.test/hook',
      NBWMS_CRM_WEBHOOK_SECRET: 'segreto',
    });
    const linkedApp = buildApp({ db: ctx.db, config });
    await linkedApp.ready();
    const withUrl = (
      await linkedApp.inject({
        method: 'GET',
        url: '/api/v1/cruscotto',
        headers: bearer(reader),
      })
    ).json().dati;
    await linkedApp.close();

    expect(without.crm_collegato).toBe(false);
    expect(withUrl.crm_collegato).toBe(true);
  });
});

describe('dashboard uncovered reservations cap', () => {
  it('riserve_scoperte is capped at 20, most negative first, with the real total', async () => {
    const pairs = 25;
    for (let i = 1; i <= pairs; i += 1) {
      const article = await ctx.db
        .insertInto('ARTICOLO')
        .values({ codice: `SC-${i}`, descrizione: `Scoperto ${i}`, serializzato: 0 })
        .returning('id_articolo')
        .executeTakeFirstOrThrow();
      await ctx.db
        .insertInto('ARTICOLO_WMS')
        .values({ id_articolo: article.id_articolo, gestione: 'quantita' })
        .execute();
      await seedStock(ctx.db, article.id_articolo, ctx.shelfA, 1);
      // libera = 1 - (1 + i) = -i: the higher i, the more negative
      await ctx.db
        .insertInto('RISERVA')
        .values({
          id_articolo: article.id_articolo,
          id_sede: ctx.siteId,
          quantita: 1 + i,
          creato_da: 1,
        })
        .execute();
    }
    const d = (await get('/api/v1/cruscotto')).json().dati;
    expect(d.riserve_scoperte_totale).toBe(pairs);
    expect(d.riserve_scoperte).toHaveLength(20);
    const libere = d.riserve_scoperte.map((r: { libera: number }) => r.libera);
    expect(libere).toEqual(Array.from({ length: 20 }, (_, k) => -(pairs - k)));
  });
});

describe('master data reads', () => {
  it('master data lists paginate with cursor', async () => {
    for (let i = 1; i <= 5; i += 1) await addCustomer(i, `Cliente ${i}`);
    const first = (await get('/api/v1/anagrafiche/clienti?limite=2')).json();
    expect(first.dati.elementi.map((c: { id_cliente: number }) => c.id_cliente)).toEqual([1, 2]);
    expect(typeof first.dati.prossimo).toBe('string');
    const second = (
      await get(`/api/v1/anagrafiche/clienti?limite=2&dopo=${first.dati.prossimo}`)
    ).json();
    expect(second.dati.elementi.map((c: { id_cliente: number }) => c.id_cliente)).toEqual([3, 4]);
    const last = (
      await get(`/api/v1/anagrafiche/clienti?limite=2&dopo=${second.dati.prossimo}`)
    ).json();
    expect(last.dati.elementi).toHaveLength(1);
    expect(last.dati.prossimo).toBeNull();
    expect((await get('/api/v1/anagrafiche/sedi')).json().dati.elementi).toHaveLength(2);
  });

  it('cerca matches codice and descrizione case-insensitively', async () => {
    const byCode = (await get('/api/v1/anagrafiche/articoli?cerca=viti')).json();
    expect(byCode.dati.elementi.map((a: { codice: string }) => a.codice)).toEqual(['VITI-M4']);
    await ctx.db
      .updateTable('ARTICOLO')
      .set({ descrizione: 'Dado esagonale' })
      .where('id_articolo', '=', ctx.otherArticleId)
      .execute();
    const byDesc = (await get('/api/v1/anagrafiche/articoli?cerca=ESAGON')).json();
    expect(byDesc.dati.elementi).toHaveLength(1);
    expect((await get('/api/v1/anagrafiche/articoli?cerca=%25')).json().dati.elementi).toHaveLength(
      0,
    );
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 1);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 1);
    const stock = (await get('/api/v1/giacenze?cerca=esagon')).json();
    expect(stock.dati).toHaveLength(1);
    expect(stock.dati[0].id_articolo).toBe(ctx.otherArticleId);
  });

  it('ordine detail includes righe', async () => {
    await addCustomer(1, 'Rossi Srl');
    await ctx.db
      .insertInto('ORDINE_CLIENTE')
      .values({ id_ordine: 7, codice: 'OC-7', id_cliente: 1, id_sede_lavoro: ctx.siteId })
      .execute();
    await ctx.db
      .insertInto('RIGA_ORDINE')
      .values({
        id_ordine: 7,
        id_articolo: ctx.articleId,
        descrizione: 'Viti',
        quantita: 4,
      })
      .execute();
    const list = (await get('/api/v1/anagrafiche/ordini?cerca=rossi&stato=confermato')).json();
    expect(list.dati.elementi).toHaveLength(1);
    const detail = (await get('/api/v1/anagrafiche/ordini/7')).json().dati;
    expect(detail).toMatchObject({ id_ordine: 7, codice: 'OC-7', cliente: 'Rossi Srl' });
    expect(detail.righe).toEqual([
      expect.objectContaining({
        id_articolo: ctx.articleId,
        codice_articolo: 'VITI-M4',
        descrizione_articolo: 'VITI-M4',
        quantita: 4,
      }),
    ]);
    expect((await get('/api/v1/anagrafiche/ordini/99')).statusCode).toBe(404);
  });

  it('unknown anagrafica tipo is 404', async () => {
    const res = await get('/api/v1/anagrafiche/pianeti');
    expect(res.statusCode).toBe(404);
    expect(res.json().errore.codice).toBe('NON_TROVATO');
  });

  it('anomalie filter by stato and tipo', async () => {
    const base = {
      tipo: 'RISERVA_SCOPERTA',
      contesto: 'prova',
      id_sede: ctx.siteId,
      descrizione: 'x',
      id_utente: 1,
    };
    await ctx.db.insertInto('ANOMALIA').values(base).execute();
    await ctx.db
      .insertInto('ANOMALIA')
      .values({ ...base, stato: 'risolta', chiusa_il: '2026-12-01T00:00:00.000Z' })
      .execute();
    const open = (await get('/api/v1/anomalie?stato=aperta')).json().dati;
    expect(open.elementi).toHaveLength(1);
    const closed = (await get('/api/v1/anomalie?stato=chiusa&tipo=RISERVA_SCOPERTA')).json().dati;
    expect(closed.elementi).toHaveLength(1);
    expect((await get('/api/v1/anomalie?tipo=ALTRO')).json().dati.elementi).toHaveLength(0);
  });
});

describe('movimenti filters', () => {
  it('movimenti filtered by causale and date range', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 4);
    await ctx.db
      .updateTable('MOVIMENTO_STOCK')
      .set({ registrato_il: '2026-11-01T10:00:00.000Z' })
      .where('id_articolo', '=', ctx.otherArticleId)
      .execute();
    const all = (await get('/api/v1/movimenti?causale=ADJUSTMENT_IN')).json().dati;
    expect(all).toHaveLength(2);
    expect((await get('/api/v1/movimenti?causale=OUTBOUND')).json().dati).toHaveLength(0);
    const day = (await get('/api/v1/movimenti?dal=2026-11-01&al=2026-11-01')).json().dati;
    expect(day).toHaveLength(1);
    expect(day[0].id_articolo).toBe(ctx.otherArticleId);
    const byLocation = (await get(`/api/v1/movimenti?id_ubicazione=${ctx.shelfA}`)).json().dati;
    expect(byLocation).toHaveLength(1);
  });
});

describe('sistema', () => {
  it('sistema hides percorso for magazzino', async () => {
    const magazzino = await cookieFor('tecnico_magazzino');
    const res = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/sistema',
      headers: { cookie: magazzino },
    });
    expect(res.statusCode).toBe(200);
    const d = res.json().dati;
    expect(d.database).toBeNull();
    expect(d.outbox).toEqual({ in_coda: 0, in_errore: 0, ultimo_errore: null });
    expect(typeof d.versione).toBe('string');
    expect(Number.isNaN(Date.parse(d.avvio_il))).toBe(false);
    const adminCookie = await cookieFor('amministratore');
    const asAdmin = await ctx.app.inject({
      method: 'GET',
      url: '/api/v1/sistema',
      headers: { cookie: adminCookie },
    });
    expect(asAdmin.json().dati.database.percorso).toEqual(expect.any(String));
    expect((await get('/api/v1/sistema', admin)).json().dati.database).not.toBeNull();
    expect((await get('/api/v1/sistema')).json().dati.database).toBeNull();
  });
});

describe('token API', () => {
  const post = (url: string, payload: unknown, headers: Record<string, string>) =>
    ctx.app.inject({ method: 'POST', url, headers, payload: payload as Record<string, unknown> });

  it('token API: admin creates, lists without hash, revokes; magazzino gets 403', async () => {
    const created = await post(
      '/api/v1/token',
      { nome: 'crm-prova', ambiti: ['wms:read'] },
      bearer(admin),
    );
    expect(created.statusCode).toBe(200);
    const { id, token } = created.json().dati;
    expect(token).toMatch(/^nbw_/);
    expect((await get('/api/v1/cruscotto', token)).statusCode).toBe(200);
    const list = (await get('/api/v1/token', admin)).json().dati;
    const mine = list.find((t: { id_token: number }) => t.id_token === id);
    expect(mine).toMatchObject({ nome: 'crm-prova', ambiti: ['wms:read'], revocato_il: null });
    expect(JSON.stringify(list)).not.toContain('hash_token');
    expect(JSON.stringify(list)).not.toContain(token);
    const revoked = await post(`/api/v1/token/${id}/revoca`, {}, bearer(admin));
    expect(revoked.statusCode).toBe(200);
    expect((await get('/api/v1/cruscotto', token)).statusCode).toBe(401);
    expect((await post(`/api/v1/token/${id}/revoca`, {}, bearer(admin))).statusCode).toBe(404);
    const magazzino = { cookie: await cookieFor('tecnico_magazzino') };
    expect(
      (await ctx.app.inject({ method: 'GET', url: '/api/v1/token', headers: magazzino }))
        .statusCode,
    ).toBe(403);
    expect(
      (await post('/api/v1/token', { nome: 'x', ambiti: ['wms:read'] }, magazzino)).statusCode,
    ).toBe(403);
    expect((await post(`/api/v1/token/${id}/revoca`, {}, magazzino)).statusCode).toBe(403);
    expect((await get('/api/v1/token')).statusCode).toBe(403);
  });

  it('token API validates name, scopes and expiry like the CLI', async () => {
    const bad = [
      { nome: 'Nome Non Valido', ambiti: ['wms:read'] },
      { nome: 'ok', ambiti: [] },
      { nome: 'ok', ambiti: ['wms:inesistente'] },
      { nome: 'ok', ambiti: ['wms:read'], scade_il: '2020-01-01' },
      { nome: 'ok', ambiti: ['wms:read'], scade_il: 'ieri' },
    ];
    for (const payload of bad) {
      const res = await post('/api/v1/token', payload, bearer(admin));
      expect(res.statusCode).toBe(400);
      expect(res.json().errore.campi).toBeDefined();
    }
    const good = await post(
      '/api/v1/token',
      { nome: 'ok', ambiti: ['wms:read'], scade_il: '2999-12-31' },
      bearer(admin),
    );
    expect(good.statusCode).toBe(200);
  });
});

describe('validation', () => {
  it('invalid filters give 400 with campi', async () => {
    for (const url of [
      '/api/v1/anomalie?stato=boh',
      '/api/v1/anagrafiche/clienti?limite=0',
      '/api/v1/anagrafiche/clienti?limite=501',
      '/api/v1/anagrafiche/clienti?dopo=%25%25%25',
      '/api/v1/anagrafiche/articoli?cerca=',
      '/api/v1/movimenti?dal=ieri',
      '/api/v1/movimenti?causale=NOPE',
    ]) {
      const res = await get(url);
      expect(res.statusCode, url).toBe(400);
      expect(res.json().errore.campi, url).toBeDefined();
    }
  });

  it('new lists default limite to 50', async () => {
    for (let i = 1; i <= 52; i += 1) await addCustomer(i, `C${i}`);
    const res = (await get('/api/v1/anagrafiche/clienti')).json();
    expect(res.dati.elementi).toHaveLength(50);
    expect(res.dati.prossimo).not.toBeNull();
  });
});

describe('stock reads carry codes and names', () => {
  it('movimenti rows include article, location and site codes', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    const [row] = (await get('/api/v1/movimenti')).json().dati;
    expect(row).toMatchObject({
      articolo_codice: 'VITI-M4',
      articolo_descrizione: expect.any(String),
      ubicazione_da_codice: null,
      ubicazione_a_codice: 'A-01-01',
      sede_nome: 'Centrale',
    });
  });

  it('movimenti ordine=desc is newest first and defaults to asc', async () => {
    for (const shelf of [ctx.shelfA, ctx.shelfB, ctx.shelfA]) {
      await seedStock(ctx.db, ctx.articleId, shelf, 1);
    }
    const asc = (await get('/api/v1/movimenti')).json().dati.map(idOf);
    const desc = (await get('/api/v1/movimenti?ordine=desc')).json().dati.map(idOf);
    expect(asc).toEqual([...asc].sort((a, b) => a - b));
    expect(desc).toEqual([...asc].reverse());
  });

  it('movimenti ordine=desc pages by dopo_id without gaps or repeats', async () => {
    for (let i = 0; i < 5; i += 1) await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 1);
    const seen: number[] = [];
    let after: number | undefined;
    for (let guard = 0; guard < 5; guard += 1) {
      const suffix = after === undefined ? '' : `&dopo_id=${after}`;
      const rows = (await get(`/api/v1/movimenti?ordine=desc&limite=2${suffix}`)).json().dati;
      if (rows.length === 0) break;
      seen.push(...rows.map(idOf));
      after = rows[rows.length - 1].id_movimento;
    }
    expect(seen).toHaveLength(5);
    expect(new Set(seen).size).toBe(5);
    expect(seen).toEqual([...seen].sort((a, b) => b - a));
  });

  it('movimenti ordine filters still apply and a bad ordine is 400', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 1);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 1);
    const rows = (
      await get(`/api/v1/movimenti?ordine=desc&id_articolo=${ctx.otherArticleId}`)
    ).json().dati;
    expect(rows).toHaveLength(1);
    expect((await get('/api/v1/movimenti?ordine=su')).statusCode).toBe(400);
  });

  it('giacenze rows include article code, description, location code and site name', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 5);
    const [row] = (await get('/api/v1/giacenze')).json().dati;
    expect(row).toMatchObject({
      articolo_codice: 'VITI-M4',
      codice_ubicazione: 'A-01-01',
      sede_nome: 'Centrale',
      articolo_serializzato: 0,
    });
    expect(typeof row.articolo_descrizione).toBe('string');
  });

  it('disponibilita rows include article code, description and site name', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 5);
    const body = (await get('/api/v1/disponibilita')).json();
    expect(body.dati[0]).toMatchObject({ articolo_codice: 'VITI-M4', sede_nome: 'Centrale' });
    expect(body.dati[0].articolo_descrizione).toEqual(expect.any(String));
    expect(body.cursore_successivo).toBeNull();
  });

  it('dashboard movimenti and riserve scoperte carry codes and site names', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 2);
    await ctx.db
      .insertInto('RISERVA')
      .values({ id_articolo: ctx.articleId, id_sede: ctx.siteId, quantita: 5, creato_da: 1 })
      .execute();
    const d = (await get('/api/v1/cruscotto')).json().dati;
    expect(d.ultimi_movimenti[0]).toMatchObject({
      articolo_codice: 'VITI-M4',
      ubicazione_a_codice: 'A-01-01',
      sede_nome: 'Centrale',
    });
    expect(d.riserve_scoperte[0]).toMatchObject({ codice: 'VITI-M4', sede_nome: 'Centrale' });
  });

  it('unita lists the serial units of an article by location and state', async () => {
    const serial = await ctx.db
      .insertInto('ARTICOLO')
      .values({ codice: 'PC-1', descrizione: 'Portatile', serializzato: 1 })
      .returning('id_articolo')
      .executeTakeFirstOrThrow();
    for (const [n, stato] of [
      ['A', 'disponibile'],
      ['B', 'bloccato'],
    ] as const) {
      await ctx.db
        .insertInto('UNITA_PRODOTTO')
        .values({
          id_articolo: serial.id_articolo,
          barcode_interno: `BC-${n}`,
          seriale_produttore: `SN-${n}`,
          presenza: 'presente',
          stato_stock: stato,
          id_sede: ctx.siteId,
          id_ubicazione: ctx.shelfA,
        })
        .execute();
    }
    const all = (await get(`/api/v1/unita?id_articolo=${serial.id_articolo}`)).json().dati;
    expect(all.elementi.map((u: { seriale_produttore: string }) => u.seriale_produttore)).toEqual([
      'SN-A',
      'SN-B',
    ]);
    const blocked = (
      await get(`/api/v1/unita?id_articolo=${serial.id_articolo}&stato=bloccato`)
    ).json().dati;
    expect(blocked.elementi).toHaveLength(1);
    expect((await get('/api/v1/unita')).statusCode).toBe(400);
  });
});

function idOf(row: { id_movimento: number }): number {
  return row.id_movimento;
}

describe('movimenti stornato_da and disponibilita cerca', () => {
  it('movimenti marks a reversed movement with the id of its reversal', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 3);
    const [original] = (await get('/api/v1/movimenti')).json().dati;
    const reversal = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/comandi/reverse-movement',
      headers: {
        ...bearer((await tokenWith(ctx.db, ['wms:admin'])).token),
        'idempotency-key': 'storno-1',
      },
      payload: { id_movimento: original.id_movimento, motivo: 'errore di carico' },
    });
    expect(reversal.statusCode).toBe(200);
    const rows = (await get('/api/v1/movimenti?ordine=desc')).json().dati;
    const reversed = rows.find(
      (r: { id_movimento: number }) => r.id_movimento === original.id_movimento,
    );
    expect(reversed.stornato_da).toBe(rows[0].id_movimento);
    expect(rows[0].stornato_da).toBeNull();
  });

  it('disponibilita cerca matches article code or description', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 1);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 1);
    const found = (await get('/api/v1/disponibilita?cerca=dadi')).json().dati;
    expect(found).toHaveLength(1);
    expect(found[0].articolo_codice).toBe('DADI-M4');
  });
});

describe('codes and names on the location and reservation lists', () => {
  it('ubicazioni carry the site name and the number of articles held', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfA, 4);
    const rows = (await get(`/api/v1/ubicazioni?id_sede=${ctx.siteId}`)).json().dati;
    const full = rows.find((u: { id_ubicazione: number }) => u.id_ubicazione === ctx.shelfA);
    const empty = rows.find((u: { id_ubicazione: number }) => u.id_ubicazione === ctx.shelfB);
    expect(full).toMatchObject({ sede_nome: 'Centrale', articoli_in_giacenza: 2 });
    expect(empty).toMatchObject({ sede_nome: 'Centrale', articoli_in_giacenza: 0 });
  });

  it('counts an article held in two states of one location once', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    await ctx.db
      .insertInto('SALDO_STOCK')
      .values({
        id_articolo: ctx.articleId,
        id_ubicazione: ctx.shelfA,
        stato_stock: 'bloccato',
        quantita: 2,
      })
      .execute();
    const rows = (await get(`/api/v1/ubicazioni?id_sede=${ctx.siteId}`)).json().dati;
    const full = rows.find((u: { id_ubicazione: number }) => u.id_ubicazione === ctx.shelfA);
    expect(full.articoli_in_giacenza).toBe(1);
  });

  it('riserve carry article code, description, site name and order code', async () => {
    await ctx.db
      .insertInto('CLIENTE')
      .values({ id_cliente: 77, tipo: 'azienda', ragione_sociale: 'Rossi Srl' })
      .execute();
    const order = await ctx.db
      .insertInto('ORDINE_CLIENTE')
      .values({ codice: 'ORD-2026-0007', id_cliente: 77, id_sede_lavoro: ctx.siteId })
      .returning('id_ordine')
      .executeTakeFirstOrThrow();
    await ctx.db
      .insertInto('RISERVA')
      .values([
        {
          id_articolo: ctx.articleId,
          id_sede: ctx.siteId,
          quantita: 2,
          id_ordine_cliente: order.id_ordine,
          creato_da: 1,
        },
        { id_articolo: ctx.articleId, id_sede: ctx.siteId, quantita: 1, creato_da: 1 },
      ])
      .execute();
    const rows = (await get('/api/v1/riserve')).json().dati;
    expect(rows).toHaveLength(2);
    expect(rows[0]).toMatchObject({
      articolo_codice: 'VITI-M4',
      articolo_descrizione: 'VITI-M4',
      sede_nome: 'Centrale',
      ordine_codice: 'ORD-2026-0007',
    });
    expect(rows[1].ordine_codice).toBeNull();
  });
});

describe('anomalie names', () => {
  it('carry the readable type and the site name', async () => {
    await ctx.db
      .insertInto('ANOMALIA')
      .values({
        tipo: 'RISERVA_SCOPERTA',
        contesto: 'stock',
        id_sede: ctx.siteId,
        descrizione: 'Prova',
        id_utente: 1,
      })
      .execute();
    const rows = (await get('/api/v1/anomalie')).json().dati.elementi;
    expect(rows).toEqual([
      expect.objectContaining({
        tipo: 'RISERVA_SCOPERTA',
        tipo_descrizione: 'Riserva non coperta dalla quantità disponibile',
        sede_nome: 'Centrale',
      }),
    ]);
  });
});
