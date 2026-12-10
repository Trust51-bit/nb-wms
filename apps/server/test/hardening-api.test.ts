import { mkdtempSync, rmSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { loadConfig } from '../src/config.js';
import { bearer, createTestContext, seedStock, type TestContext, tokenWith } from './helpers.js';

let ctx: TestContext;
let reader: string;
let admin: string;
let stockToken: string;

beforeEach(async () => {
  ctx = await createTestContext();
  reader = (await tokenWith(ctx.db, ['wms:read'])).token;
  admin = (await tokenWith(ctx.db, ['wms:read', 'wms:admin', 'wms:anagrafiche', 'wms:stock']))
    .token;
  stockToken = (await tokenWith(ctx.db, ['wms:read', 'wms:stock'])).token;
});

afterEach(async () => {
  await ctx.close();
});

const get = (url: string, token = reader) =>
  ctx.app.inject({ method: 'GET', url, headers: bearer(token) });
const post = (name: string, body: unknown, token = admin, key = `k-${Math.random()}`) =>
  ctx.app.inject({
    method: 'POST',
    url: `/api/v1/comandi/${name}`,
    headers: { ...bearer(token), 'idempotency-key': key },
    payload: body as Record<string, unknown>,
  });
const put = (url: string, body: unknown, token = admin) =>
  ctx.app.inject({
    method: 'PUT',
    url,
    headers: bearer(token),
    payload: body as Record<string, unknown>,
  });

describe('A2-I1 reserve with a tiny quantity', () => {
  it('A2-I1 reserve 0.0004 answers 400, not 500', async () => {
    const res = await post(
      'reserve',
      { id_articolo: ctx.articleId, id_sede: ctx.siteId, quantita: 0.0004 },
      stockToken,
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().errore.codice).toBe('ERRORE_VALIDAZIONE');
  });
  it('M-6 reserve on an unknown site answers 409 RIFERIMENTO_MANCANTE', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.shelfA, 5);
    const res = await post(
      'reserve',
      { id_articolo: ctx.articleId, id_sede: 777, quantita: 1 },
      stockToken,
    );
    expect(res.statusCode).toBe(409);
    expect(res.json().errore.codice).toBe('RIFERIMENTO_MANCANTE');
  });
});

describe('I-6 permission before validation', () => {
  it('I-6 a read-only token gets 403 for an empty command body', async () => {
    const res = await post('adjust-authorized', {}, reader);
    expect(res.statusCode).toBe(403);
    expect(res.json().errore.campi).toBeUndefined();
  });
  it('I-6 a read-only token gets 403 for an empty master data body', async () => {
    const res = await put('/api/v1/anagrafiche/sedi/1', {}, reader);
    expect(res.statusCode).toBe(403);
    expect(res.json().errore.campi).toBeUndefined();
  });
  it('I-6 a read-only token gets 403 even with a missing Idempotency-Key', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/comandi/adjust-authorized',
      headers: bearer(reader),
      payload: {},
    });
    expect(res.statusCode).toBe(403);
  });
});

describe('I-7 canonical ids', () => {
  it.each(['1e3', '0x10', '+5', '007', '%205', '9007199254740992', '1.0', '-1', '0', 'abc'])(
    'I-7 PUT sedi/%s is 400 and creates nothing',
    async (raw) => {
      const res = await put(`/api/v1/anagrafiche/sedi/${raw}`, { nome: 'X', tipo: 'locale' });
      expect(res.statusCode).toBe(400);
      const sites = await ctx.db.selectFrom('SEDE').select('id_sede').execute();
      expect(sites).toHaveLength(2);
    },
  );
  it('I-7 a canonical id still works', async () => {
    const res = await put('/api/v1/anagrafiche/sedi/50', { nome: 'X', tipo: 'locale' });
    expect(res.statusCode).toBe(200);
  });
  it.each(['1.0', '1e0', '01', '+1'])('I-7 GET ubicazioni/%s is 400', async (raw) => {
    expect((await get(`/api/v1/ubicazioni/${raw}`)).statusCode).toBe(400);
  });
  it.each([
    '/api/v1/giacenze?id_articolo=1e3',
    '/api/v1/movimenti?dopo_id=0x10',
    '/api/v1/movimenti?limite=1e2',
    '/api/v1/movimenti?id_articolo=%201',
    '/api/v1/movimenti?id_articolo=007',
  ])('I-7 query %s is 400', async (url) => {
    expect((await get(url)).statusCode).toBe(400);
  });
  it('I-7 dopo_id=0 is still accepted', async () => {
    expect((await get('/api/v1/movimenti?dopo_id=0')).statusCode).toBe(200);
  });
  it('M-5 an unknown location type in the query is 400', async () => {
    expect((await get('/api/v1/ubicazioni?tipo=x')).statusCode).toBe(400);
  });
});

describe('M-1 / M-2 / M-3 framework errors use the envelope', () => {
  it('M-1 a bad URL answers 400 in the envelope', async () => {
    const res = await get('/api/v1/anagrafiche/sedi/%');
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({ ok: false, errore: { codice: 'ERRORE_VALIDAZIONE' } });
  });
  it('M-3 text/plain body answers 415 in the envelope', async () => {
    const res = await ctx.app.inject({
      method: 'POST',
      url: '/api/v1/comandi/reserve',
      headers: { ...bearer(stockToken), 'content-type': 'text/plain', 'idempotency-key': 'k' },
      payload: '{"id_articolo":1}',
    });
    expect(res.statusCode).toBe(415);
    expect(res.json().ok).toBe(false);
    expect(res.json().errore.messaggio).toMatch(/application\/json/);
  });
  it('M-2 a wrong method on an existing path answers 405 with Allow', async () => {
    const res = await ctx.app.inject({
      method: 'DELETE',
      url: '/api/v1/giacenze',
      headers: bearer(reader),
    });
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toContain('GET');
    expect(res.json().ok).toBe(false);
  });
  it('M-2 GET on a command path answers 405, an unknown path stays 404', async () => {
    const res = await get('/api/v1/comandi/reserve');
    expect(res.statusCode).toBe(405);
    expect(res.headers.allow).toContain('POST');
    expect((await get('/api/v1/nonesiste')).statusCode).toBe(404);
  });
  it('M-1 an oversized header answers 431 in the envelope', async () => {
    await ctx.app.listen({ port: 0, host: '127.0.0.1' });
    const { port } = ctx.app.server.address() as AddressInfo;
    const response = await new Promise<{ status: number; body: string }>((resolve, reject) => {
      const req = httpRequest(
        {
          port,
          host: '127.0.0.1',
          path: '/api/v1/giacenze',
          headers: { 'x-big': 'a'.repeat(40_000) },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body }));
        },
      );
      req.on('error', reject);
      req.end();
    });
    expect(response.status).toBe(431);
    expect(JSON.parse(response.body)).toMatchObject({ ok: false });
  });
});

describe('A2-I3 keyset pagination of giacenze and disponibilita', () => {
  beforeEach(async () => {
    for (const shelf of [ctx.shelfA, ctx.shelfB]) {
      await seedStock(ctx.db, ctx.articleId, shelf, 1);
      await seedStock(ctx.db, ctx.otherArticleId, shelf, 1);
    }
  });
  it('A2-I3 giacenze pages through every row exactly once', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let guard = 0; guard < 10; guard++) {
      const res = await get(
        `/api/v1/giacenze?limite=3${cursor === null ? '' : `&cursore=${encodeURIComponent(cursor)}`}`,
      );
      expect(res.statusCode).toBe(200);
      const body = res.json();
      for (const row of body.dati)
        seen.push(`${row.id_articolo}/${row.id_ubicazione}/${row.stato_stock}`);
      cursor = body.cursore_successivo;
      if (cursor === null) break;
    }
    expect(seen).toHaveLength(4);
    expect(new Set(seen).size).toBe(4);
  });
  it('A2-I3 giacenze default limit is 500, max 1000, 1001 is 400', async () => {
    expect((await get('/api/v1/giacenze?limite=1000')).statusCode).toBe(200);
    expect((await get('/api/v1/giacenze?limite=1001')).statusCode).toBe(400);
    expect((await get('/api/v1/giacenze')).json().cursore_successivo).toBeNull();
  });
  it('A2-I3 a malformed cursor is 400', async () => {
    expect((await get('/api/v1/giacenze?cursore=abc')).statusCode).toBe(400);
    expect((await get('/api/v1/disponibilita?cursore=1.x')).statusCode).toBe(400);
  });
  it('A2-I3 a cursor with ids beyond the safe integer range is 400', async () => {
    const unsafe = '9999999999999999';
    expect((await get(`/api/v1/giacenze?cursore=${unsafe}.1.disponibile`)).statusCode).toBe(400);
    expect((await get(`/api/v1/disponibilita?cursore=1.${unsafe}`)).statusCode).toBe(400);
  });
  it('A2-I3 disponibilita pages by (id_articolo, id_sede)', async () => {
    await seedStock(ctx.db, ctx.articleId, ctx.otherShelf, 2);
    const first = (await get('/api/v1/disponibilita?limite=1')).json();
    expect(first.dati).toHaveLength(1);
    expect(first.cursore_successivo).toMatch(/^\d+\.\d+$/);
    const seen = [`${first.dati[0].id_articolo}/${first.dati[0].id_sede}`];
    let cursor: string | null = first.cursore_successivo;
    while (cursor !== null) {
      const page = (await get(`/api/v1/disponibilita?limite=1&cursore=${cursor}`)).json();
      for (const row of page.dati) seen.push(`${row.id_articolo}/${row.id_sede}`);
      cursor = page.cursore_successivo;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    expect([...seen]).toEqual([...seen].sort());
  });
});

describe('A2-I2 database busy answers 503', () => {
  it('A2-I2 a write blocked by another process answers 503 in Italian', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'nbwms-busy-'));
    const path = join(dir, 'db.sqlite');
    const handle = openDatabase(path);
    await migrateToLatest(handle.db);
    await handle.db.insertInto('SEDE').values({ nome: 'Centrale', tipo: 'centrale' }).execute();
    handle.raw.exec('PRAGMA busy_timeout = 0');
    const app = buildApp({ db: handle.db, config: loadConfig(undefined, {}) });
    await app.ready();
    const { token } = await tokenWith(handle.db, ['wms:admin']);
    const other = new DatabaseSync(path);
    other.exec('BEGIN IMMEDIATE');
    try {
      const res = await app.inject({
        method: 'POST',
        url: '/api/v1/comandi/create-location',
        headers: { ...bearer(token), 'idempotency-key': 'busy-1' },
        payload: { id_sede: 1, codice: 'Z-1', descrizione: 'z', tipo: 'stoccaggio' },
      });
      expect(res.statusCode).toBe(503);
      expect(res.json().errore.messaggio).toMatch(/occupato/i);

      // Lock released: the same Idempotency-Key now executes exactly once.
      other.exec('ROLLBACK');
      const retry = await app.inject({
        method: 'POST',
        url: '/api/v1/comandi/create-location',
        headers: { ...bearer(token), 'idempotency-key': 'busy-1' },
        payload: { id_sede: 1, codice: 'Z-1', descrizione: 'z', tipo: 'stoccaggio' },
      });
      expect(retry.statusCode).toBe(200);
      const executed = await handle.db
        .selectFrom('COMANDO_ESEGUITO')
        .selectAll()
        .where('chiave_idempotenza', '=', 'busy-1')
        .execute();
      expect(executed).toHaveLength(1);
      const locations = await handle.db
        .selectFrom('UBICAZIONE')
        .select('id_ubicazione')
        .where('codice', '=', 'Z-1')
        .execute();
      expect(locations).toHaveLength(1);

      // A further retry replays the stored response and changes nothing.
      const again = await app.inject({
        method: 'POST',
        url: '/api/v1/comandi/create-location',
        headers: { ...bearer(token), 'idempotency-key': 'busy-1' },
        payload: { id_sede: 1, codice: 'Z-1', descrizione: 'z', tipo: 'stoccaggio' },
      });
      expect(again.statusCode).toBe(retry.statusCode);
      expect(again.json()).toEqual(retry.json());
      const afterReplay = await handle.db
        .selectFrom('COMANDO_ESEGUITO')
        .select('chiave_idempotenza')
        .where('chiave_idempotenza', '=', 'busy-1')
        .execute();
      expect(afterReplay).toHaveLength(1);
    } finally {
      try {
        other.exec('ROLLBACK');
      } catch {
        // already released above
      }
      other.close();
      await app.close();
      await handle.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('M-11 slow requests', () => {
  it('M-11 the server drops requests that take longer than a minute', () => {
    expect(ctx.app.server.requestTimeout).toBe(60_000);
  });
});
