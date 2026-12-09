import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { bearer, createTestContext, seedStock, type TestContext, tokenWith } from './helpers.js';

let ctx: TestContext;
let reader: string;
let stockToken: string;

beforeEach(async () => {
  ctx = await createTestContext();
  reader = (await tokenWith(ctx.db, ['wms:read'])).token;
  stockToken = (await tokenWith(ctx.db, ['wms:read', 'wms:stock'])).token;
});

afterEach(async () => {
  await ctx.close();
});

const get = (url: string, token = reader) =>
  ctx.app.inject({ method: 'GET', url, headers: bearer(token) });

function moveInput(quantita = 2) {
  return {
    id_articolo: ctx.articleId,
    quantita,
    id_ubicazione_da: ctx.shelfA,
    id_ubicazione_a: ctx.shelfB,
    stato: 'disponibile',
  };
}

function postCommand(name: string, body: unknown, key?: string, token = stockToken) {
  return ctx.app.inject({
    method: 'POST',
    url: `/api/v1/comandi/${name}`,
    headers: { ...bearer(token), ...(key === undefined ? {} : { 'idempotency-key': key }) },
    payload: body as Record<string, unknown>,
  });
}

describe('read routes', () => {
  beforeEach(async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
    await seedStock(ctx.db, ctx.otherArticleId, ctx.shelfB, 4);
    await seedStock(ctx.db, ctx.articleId, ctx.otherShelf, 7);
  });

  it('giacenze are filtered by article, site, location and state', async () => {
    const all = (await get('/api/v1/giacenze')).json();
    expect(all.dati).toHaveLength(3);
    const byArticle = (await get(`/api/v1/giacenze?id_articolo=${ctx.articleId}`)).json();
    expect(byArticle.dati).toHaveLength(2);
    const bySite = (
      await get(`/api/v1/giacenze?id_articolo=${ctx.articleId}&id_sede=${ctx.siteId}`)
    ).json();
    expect(bySite.dati).toEqual([
      expect.objectContaining({
        id_articolo: ctx.articleId,
        id_ubicazione: ctx.shelfA,
        id_sede: ctx.siteId,
        stato_stock: 'disponibile',
        quantita: 10,
      }),
    ]);
    const byLocation = (await get(`/api/v1/giacenze?id_ubicazione=${ctx.shelfB}`)).json();
    expect(byLocation.dati).toHaveLength(1);
    const blocked = (await get('/api/v1/giacenze?stato=bloccato')).json();
    expect(blocked.dati).toEqual([]);
  });

  it('invalid query → 400 ERRORE_VALIDAZIONE with fields', async () => {
    const res = await get('/api/v1/giacenze?stato=perso&id_articolo=abc');
    expect(res.statusCode).toBe(400);
    const body = res.json();
    expect(body.ok).toBe(false);
    expect(body.errore.codice).toBe('ERRORE_VALIDAZIONE');
    expect(Object.keys(body.errore.campi)).toEqual(
      expect.arrayContaining(['stato', 'id_articolo']),
    );
  });

  it('disponibilita comes from V_DISPONIBILITA, filtered', async () => {
    const res = await get(
      `/api/v1/disponibilita?id_articolo=${ctx.articleId}&id_sede=${ctx.siteId}`,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().dati).toEqual([
      expect.objectContaining({
        id_sede: ctx.siteId,
        id_articolo: ctx.articleId,
        fisica: 10,
        disponibile: 10,
        libera: 10,
      }),
    ]);
  });

  it('movimenti are ordered by id and paginated with limite and dopo_id', async () => {
    const first = (await get('/api/v1/movimenti?limite=2')).json().dati;
    expect(first).toHaveLength(2);
    expect(first[0].id_movimento).toBeLessThan(first[1].id_movimento);
    const next = (await get(`/api/v1/movimenti?limite=2&dopo_id=${first[1].id_movimento}`)).json()
      .dati;
    expect(next).toHaveLength(1);
    expect(next[0].id_movimento).toBeGreaterThan(first[1].id_movimento);
    const bySite = (await get(`/api/v1/movimenti?id_sede=${ctx.otherSiteId}`)).json().dati;
    expect(bySite).toHaveLength(1);
    expect((await get('/api/v1/movimenti?limite=501')).statusCode).toBe(400);
  });

  it('ubicazioni list and single location sheet with balances', async () => {
    const list = (await get(`/api/v1/ubicazioni?id_sede=${ctx.siteId}`)).json().dati;
    expect(list.map((u: { codice: string }) => u.codice)).toEqual(['A-01-01', 'A-01-02']);
    const sheet = (await get(`/api/v1/ubicazioni/${ctx.shelfA}`)).json().dati;
    expect(sheet).toMatchObject({ id_ubicazione: ctx.shelfA, codice: 'A-01-01' });
    expect(sheet.saldi).toEqual([
      expect.objectContaining({ id_articolo: ctx.articleId, quantita: 10 }),
    ]);
    const missing = await get('/api/v1/ubicazioni/999999');
    expect(missing.statusCode).toBe(404);
    expect(missing.json().errore.codice).toBe('NON_TROVATO');
  });

  it('riserve created through the API are listed', async () => {
    const res = await postCommand(
      'reserve',
      { id_articolo: ctx.articleId, id_sede: ctx.siteId, quantita: 3 },
      'ris-1',
    );
    expect(res.statusCode).toBe(200);
    const riserve = (await get(`/api/v1/riserve?id_sede=${ctx.siteId}&stato=attiva`)).json().dati;
    expect(riserve).toEqual([expect.objectContaining({ quantita: 3, stato: 'attiva' })]);
  });
});

describe('command routes', () => {
  beforeEach(async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 10);
  });

  it('move-stock without Idempotency-Key → 400 ERRORE_VALIDAZIONE', async () => {
    const res = await postCommand('move-stock', moveInput());
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ ok: false, errore: { codice: 'ERRORE_VALIDAZIONE' } });
  });

  it('an over-long Idempotency-Key → 400', async () => {
    const res = await postCommand('move-stock', moveInput(), 'k'.repeat(201));
    expect(res.statusCode).toBe(400);
  });

  it('the same key twice returns the same response and moves stock once', async () => {
    const first = await postCommand('move-stock', moveInput(), 'mv-1');
    expect(first.statusCode).toBe(200);
    expect(first.json().ok).toBe(true);
    const second = await postCommand('move-stock', moveInput(), 'mv-1');
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(first.json());
    const stock = (await get(`/api/v1/giacenze?id_ubicazione=${ctx.shelfB}`)).json().dati;
    expect(stock[0].quantita).toBe(2);
    expect(ctx.committed.count).toBe(1);
  });

  it('the same key with a different body → 409 CHIAVE_IDEMPOTENZA_RIUSATA', async () => {
    await postCommand('move-stock', moveInput(1), 'mv-2');
    const res = await postCommand('move-stock', moveInput(2), 'mv-2');
    expect(res.statusCode).toBe(409);
    expect(res.json().errore.codice).toBe('CHIAVE_IDEMPOTENZA_RIUSATA');
  });

  it('a token without wms:stock → 403 NON_AUTORIZZATO', async () => {
    const res = await postCommand('move-stock', moveInput(), 'mv-3', reader);
    expect(res.statusCode).toBe(403);
    expect(res.json().errore.codice).toBe('NON_AUTORIZZATO');
  });

  it('a domain error → 422 with the error envelope', async () => {
    const res = await postCommand('move-stock', moveInput(50), 'mv-4');
    expect(res.statusCode).toBe(422);
    const body = res.json();
    expect(body).toEqual({
      ok: false,
      errore: { codice: 'SALDO_INSUFFICIENTE', messaggio: expect.any(String) },
    });
  });

  it('invalid input → 400 with Italian field messages', async () => {
    const res = await postCommand('move-stock', { ...moveInput(), quantita: -1 }, 'mv-5');
    expect(res.statusCode).toBe(400);
    expect(res.json().errore.campi).toHaveProperty('quantita');
  });

  it('malformed JSON → 400 ERRORE_VALIDAZIONE', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/comandi/move-stock',
      headers: {
        ...bearer(stockToken),
        'idempotency-key': 'mv-6',
        'content-type': 'application/json',
      },
      payload: '{"id_articolo":',
    });
    expect(res.statusCode).toBe(400);
    expect(res.json().errore.codice).toBe('ERRORE_VALIDAZIONE');
  });

  it('an unknown command → 404 NON_TROVATO', async () => {
    const res = await postCommand('teleport-stock', {}, 'x-1');
    expect(res.statusCode).toBe(404);
    expect(res.json().errore.codice).toBe('NON_TROVATO');
  });

  it('a throwing onCommitted never breaks the response', async () => {
    const local = await createTestContextWithThrowingHook();
    try {
      await seedStock(local.db, local.articleId, local.shelfA, 5);
      const token = (await tokenWith(local.db, ['wms:stock'])).token;
      const res = await local.app.inject({
        method: 'POST',
        url: '/api/v1/comandi/move-stock',
        headers: { ...bearer(token), 'idempotency-key': 'boom-1' },
        payload: {
          id_articolo: local.articleId,
          quantita: 1,
          id_ubicazione_da: local.shelfA,
          id_ubicazione_a: local.shelfB,
          stato: 'disponibile',
        },
      });
      expect(res.statusCode).toBe(200);
    } finally {
      await local.close();
    }
  });

  it('import-locations-csv accepts JSON with the CSV text (admin scope)', async () => {
    const admin = (await tokenWith(ctx.db, ['wms:admin'])).token;
    const csv =
      'codice;descrizione;tipo;zona;corsia;scaffale;livello;posizione\nC-01-01;Scaffale C;stoccaggio;C;01;01;;\n';
    const res = await postCommand(
      'import-locations-csv',
      { id_sede: ctx.siteId, csv },
      'csv-1',
      admin,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().ok).toBe(true);
  });
});

describe('master data', () => {
  const put = (url: string, body: unknown, token: string, key?: string) =>
    ctx.app.inject({
      method: 'PUT',
      url,
      headers: { ...bearer(token), ...(key === undefined ? {} : { 'idempotency-key': key }) },
      payload: body as Record<string, unknown>,
    });

  it('upsert → 200 { creato } and then readable through the API', async () => {
    const crm = (await tokenWith(ctx.db, ['wms:read', 'wms:anagrafiche'])).token;
    const first = await put(
      '/api/v1/anagrafiche/sedi/500',
      { nome: 'Magazzino Sud', tipo: 'locale' },
      crm,
    );
    expect(first.statusCode).toBe(200);
    expect(first.json()).toEqual({ ok: true, dati: { creato: true } });
    const again = await put(
      '/api/v1/anagrafiche/sedi/500',
      { tipo: 'locale', nome: 'Magazzino Sud' },
      crm,
    );
    expect(again.json()).toEqual({ ok: true, dati: { creato: false } });
    const updated = await put(
      '/api/v1/anagrafiche/sedi/500',
      { nome: 'Magazzino Sud 2', tipo: 'locale' },
      crm,
    );
    expect(updated.json()).toEqual({ ok: true, dati: { creato: false } });
    const site = await ctx.db
      .selectFrom('SEDE')
      .select('nome')
      .where('id_sede', '=', 500)
      .executeTakeFirstOrThrow();
    expect(site.nome).toBe('Magazzino Sud 2');
    const stock = await get('/api/v1/disponibilita?id_sede=500', crm);
    expect(stock.statusCode).toBe(200);
  });

  it('A → B → A without Idempotency-Key leaves the record at A', async () => {
    const crm = (await tokenWith(ctx.db, ['wms:anagrafiche'])).token;
    const url = '/api/v1/anagrafiche/sedi/600';
    for (const nome of ['Sede A', 'Sede B', 'Sede A']) {
      const res = await put(url, { nome, tipo: 'locale' }, crm);
      expect(res.statusCode).toBe(200);
    }
    const site = await ctx.db
      .selectFrom('SEDE')
      .select('nome')
      .where('id_sede', '=', 600)
      .executeTakeFirstOrThrow();
    expect(site.nome).toBe('Sede A');
  });

  it('an explicit Idempotency-Key is honoured: a resend replays', async () => {
    const crm = (await tokenWith(ctx.db, ['wms:anagrafiche'])).token;
    const url = '/api/v1/anagrafiche/sedi/700';
    const body = { nome: 'Sede K', tipo: 'locale' };
    const created = { ok: true, dati: { creato: true } };
    expect((await put(url, body, crm, 'crm-k-1')).json()).toEqual(created);
    expect((await put(url, body, crm, 'crm-k-1')).json()).toEqual(created);
  });

  it('a missing reference → 409 RIFERIMENTO_MANCANTE', async () => {
    const crm = (await tokenWith(ctx.db, ['wms:anagrafiche'])).token;
    const res = await put(
      '/api/v1/anagrafiche/ordini-clienti/9',
      { codice: 'OC-9', id_cliente: 777, id_sede_lavoro: ctx.siteId, righe: [] },
      crm,
      'oc-9',
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().errore.codice).toBe('RIFERIMENTO_MANCANTE');
  });

  it('unknown type → 404, bad id → 400, missing scope → 403', async () => {
    const crm = (await tokenWith(ctx.db, ['wms:anagrafiche'])).token;
    expect((await put('/api/v1/anagrafiche/pianeti/1', {}, crm)).statusCode).toBe(404);
    expect(
      (await put('/api/v1/anagrafiche/sedi/abc', { nome: 'X', tipo: 'locale' }, crm)).statusCode,
    ).toBe(400);
    expect(
      (await put('/api/v1/anagrafiche/sedi/1', { nome: 'X', tipo: 'locale' }, reader)).statusCode,
    ).toBe(403);
  });
});

describe('unexpected errors', () => {
  it('→ 500 ERRORE_INTERNO with a generic Italian message and no internals', async () => {
    const local = await createTestContext();
    const token = (await tokenWith(local.db, ['wms:read'])).token;
    await local.handle.close();
    const res = await local.app.inject({
      method: 'GET',
      url: '/api/v1/giacenze',
      headers: bearer(token),
    });
    await local.app.close();
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({
      ok: false,
      errore: { codice: 'ERRORE_INTERNO', messaggio: expect.stringMatching(/Errore interno/) },
    });
    expect(res.body).not.toMatch(/sqlite|database|stack/i);
  });
});

async function createTestContextWithThrowingHook(): Promise<TestContext> {
  return createTestContext({
    onCommitted: () => {
      throw new Error('worker down');
    },
  });
}
