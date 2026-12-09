import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { OutboxWorker } from '../src/outbox-worker.js';
import { type RunningServer, startServer } from '../src/server.js';
import { bearer, tokenWith } from './helpers.js';

// End to end: token -> real commands over HTTP -> onCommitted wakes the worker -> a real fake CRM
// receives signed stock.cambiato events whose last snapshot matches GET /disponibilita.

const SECRET = 'segreto-e2e';
const WAIT_MS = 5_000;
const POLL_MS = 20;

type Delivery = { headers: Record<string, string | string[] | undefined>; body: string };

let dir: string;
let crmServer: Server;
let deliveries: Delivery[];
let server: RunningServer;
let worker: OutboxWorker;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-e2e-'));
  deliveries = [];
  crmServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      deliveries.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
      res.writeHead(200).end('ok');
    });
  });
  await new Promise<void>((resolve) => crmServer.listen(0, '127.0.0.1', resolve));
  const crmUrl = `http://127.0.0.1:${(crmServer.address() as AddressInfo).port}/hook`;
  const config = {
    ...loadConfig(undefined, {
      NBWMS_DB: join(dir, 'e2e.sqlite'),
      NBWMS_CRM_WEBHOOK_URL: crmUrl,
      NBWMS_CRM_WEBHOOK_SECRET: SECRET,
    }),
    port: 0,
  };
  server = await startServer(config, {
    logger: false,
    onCommitted: () => worker?.wake(),
  });
  worker = new OutboxWorker(server.db, config);
  worker.start();
});

afterEach(async () => {
  await worker.stop();
  await server.close();
  await new Promise<void>((resolve) => {
    crmServer.closeAllConnections();
    crmServer.close(() => resolve());
  });
  rmSync(dir, { recursive: true, force: true });
});

async function waitFor(condition: () => boolean | Promise<boolean>): Promise<void> {
  const deadline = Date.now() + WAIT_MS;
  while (!(await condition())) {
    if (Date.now() > deadline) throw new Error('timeout in attesa della condizione');
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

describe('CRM end to end', () => {
  it('delivers signed stock.cambiato events matching GET /disponibilita', async () => {
    const db = server.db;
    const site = await db
      .insertInto('SEDE')
      .values({ nome: 'Centrale', tipo: 'centrale' })
      .returning('id_sede')
      .executeTakeFirstOrThrow();
    const location = await db
      .insertInto('UBICAZIONE')
      .values({
        id_sede: site.id_sede,
        codice: 'A-01-01',
        descrizione: 'A-01-01',
        tipo: 'stoccaggio',
      })
      .returning('id_ubicazione')
      .executeTakeFirstOrThrow();
    const article = await db
      .insertInto('ARTICOLO')
      .values({ codice: 'VITI-M4', descrizione: 'Viti', serializzato: 0 })
      .returning('id_articolo')
      .executeTakeFirstOrThrow();
    await db
      .insertInto('ARTICOLO_WMS')
      .values({ id_articolo: article.id_articolo, gestione: 'quantita' })
      .execute();
    const { token } = await tokenWith(db, ['wms:read', 'wms:stock', 'wms:admin']);
    const call = (path: string, init: { key?: string; body?: unknown } = {}) =>
      fetch(`${server.address}/api/v1/${path}`, {
        method: init.body === undefined ? 'GET' : 'POST',
        headers: {
          ...bearer(token),
          ...(init.key === undefined ? {} : { 'idempotency-key': init.key }),
          ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
        },
        ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
      });

    const adjust = await call('comandi/adjust-authorized', {
      key: 'e2e-adjust',
      body: {
        tipo: 'ADJUSTMENT_IN',
        id_articolo: article.id_articolo,
        quantita: 10,
        id_ubicazione: location.id_ubicazione,
        stato: 'disponibile',
        motivo: 'giacenza iniziale',
      },
    });
    expect(adjust.status).toBe(200);
    const reserve = await call('comandi/reserve', {
      key: 'e2e-reserve',
      body: { id_articolo: article.id_articolo, id_sede: site.id_sede, quantita: 4 },
    });
    expect(reserve.status).toBe(200);

    await waitFor(() => deliveries.length >= 2);

    for (const delivery of deliveries) {
      const timestamp = String(delivery.headers['x-nbwms-timestamp']);
      const expected = createHmac('sha256', SECRET)
        .update(`${timestamp}.${delivery.body}`)
        .digest('hex');
      expect(delivery.headers['x-nbwms-firma']).toBe(`sha256=${expected}`);
    }
    const events = deliveries.map(
      (d) => JSON.parse(d.body) as { id: number; tipo: string; dati: Record<string, number> },
    );
    expect(events.every((e) => e.tipo === 'stock.cambiato')).toBe(true);
    expect(events.map((e) => e.id)).toEqual([...events.map((e) => e.id)].sort((a, b) => a - b));
    const last = events[events.length - 1]?.dati;

    const availability = (await (
      await call(`disponibilita?id_articolo=${article.id_articolo}&id_sede=${site.id_sede}`)
    ).json()) as {
      dati: Record<string, number>[];
    };
    expect(availability.dati).toHaveLength(1);
    expect(last).toMatchObject({
      id_articolo: article.id_articolo,
      id_sede: site.id_sede,
      fisica: 10,
      disponibile: 10,
      riservata: 4,
      libera: 6,
    });
    expect(availability.dati[0]).toMatchObject({
      fisica: last?.fisica,
      in_controllo: last?.in_controllo,
      bloccata: last?.bloccata,
      disponibile: last?.disponibile,
      riservata: last?.riservata,
      libera: last?.libera,
    });
    await waitFor(async () => {
      const rows = await db.selectFrom('OUTBOX_EVENTO').select('stato').execute();
      return rows.length > 0 && rows.every((row) => row.stato === 'inviato');
    });
  });
});
