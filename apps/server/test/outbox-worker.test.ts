import { createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type DatabaseHandle, type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import type { Kysely } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OutboxWorker, signPayload } from '../src/outbox-worker.js';

const SECRET = 'segreto-di-prova';
const T0 = new Date('2026-03-10T10:00:00.000Z');

type Received = { headers: IncomingMessage['headers']; body: string };
type Handler = (req: IncomingMessage, res: ServerResponse, n: number) => void;

class FakeCrm {
  readonly received: Received[] = [];
  handler: Handler = (_req, res) => res.writeHead(200).end('ok');
  private readonly server: Server;
  url = '';

  constructor() {
    this.server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        this.received.push({ headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        this.handler(req, res, this.received.length);
      });
    });
  }

  async start(): Promise<void> {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/hook`;
  }

  async stop(): Promise<void> {
    this.server.closeAllConnections();
    await new Promise<void>((resolve) => this.server.close(() => resolve()));
  }
}

function fakeClock(start: Date) {
  let current = start.getTime();
  return {
    now: () => new Date(current),
    advance(ms: number) {
      current += ms;
    },
  };
}

let handle: DatabaseHandle;
let db: Kysely<DB>;
let crm: FakeCrm;
let siteId: number;

beforeEach(async () => {
  handle = openDatabase(':memory:');
  db = handle.db;
  await migrateToLatest(db);
  const site = await db
    .insertInto('SEDE')
    .values({ nome: 'Centrale', tipo: 'centrale' })
    .returning('id_sede')
    .executeTakeFirstOrThrow();
  siteId = site.id_sede;
  crm = new FakeCrm();
  await crm.start();
});

afterEach(async () => {
  await crm.stop();
  await handle.close();
});

async function addEvent(overrides: { creato_il?: string } = {}): Promise<number> {
  const row = await db
    .insertInto('OUTBOX_EVENTO')
    .values({
      tipo: 'stock.cambiato',
      payload: JSON.stringify({ id_articolo: 1, id_sede: siteId, fisica: 5, disponibile: 5 }),
      ...(overrides.creato_il === undefined ? {} : { creato_il: overrides.creato_il }),
    })
    .returning('id_evento')
    .executeTakeFirstOrThrow();
  return row.id_evento;
}

const eventRow = (id: number) =>
  db.selectFrom('OUTBOX_EVENTO').selectAll().where('id_evento', '=', id).executeTakeFirstOrThrow();

function makeWorker(clock = fakeClock(T0), timeoutMs = 2_000, webhookUrl: string | null = crm.url) {
  const worker = new OutboxWorker(
    db,
    { crm: { ...(webhookUrl === null ? {} : { webhookUrl }), webhookSecret: SECRET, timeoutMs } },
    clock,
  );
  return { worker, clock };
}

describe('signPayload', () => {
  it('is sha256= plus the hex HMAC of "timestamp.body"', () => {
    const expected = createHmac('sha256', SECRET).update('1700000000.{"a":1}').digest('hex');
    expect(signPayload(SECRET, 1_700_000_000, '{"a":1}')).toBe(`sha256=${expected}`);
  });
});

describe('OutboxWorker', () => {
  it('delivers an event with a verifiable signature and marks it inviato', async () => {
    const id = await addEvent();
    const { worker } = makeWorker();

    expect(await worker.drain()).toBe(1);

    const [req] = crm.received;
    expect(req).toBeDefined();
    const timestamp = req?.headers['x-nbwms-timestamp'] as string;
    expect(Number(timestamp)).toBe(Math.floor(T0.getTime() / 1000));
    const expected = `sha256=${createHmac('sha256', SECRET).update(`${timestamp}.${req?.body}`).digest('hex')}`;
    expect(req?.headers['x-nbwms-firma']).toBe(expected);
    expect(req?.headers['x-nbwms-evento']).toBe(String(id));
    expect(req?.headers['content-type']).toContain('application/json');
    const body = JSON.parse(req?.body ?? '');
    expect(body).toMatchObject({ id, sequenza: id, tipo: 'stock.cambiato' });
    expect(body.dati).toMatchObject({ fisica: 5, id_sede: siteId });
    expect(typeof body.creato_il).toBe('string');
    const row = await eventRow(id);
    expect(row.stato).toBe('inviato');
    expect(row.inviato_il).not.toBeNull();
  });

  it('sends nothing without a webhook URL', async () => {
    const id = await addEvent();
    const { worker } = makeWorker(fakeClock(T0), 2_000, null);
    expect(await worker.drain()).toBe(0);
    expect(crm.received).toHaveLength(0);
    expect((await eventRow(id)).stato).toBe('da_inviare');
  });

  it('refuses to be built with a URL but no secret', () => {
    expect(() => new OutboxWorker(db, { crm: { webhookUrl: crm.url, timeoutMs: 1_000 } })).toThrow(
      /segreto/i,
    );
  });

  it('retries after a 500 and delivers once on the second attempt', async () => {
    crm.handler = (_req, res, n) => res.writeHead(n === 1 ? 500 : 200).end();
    const id = await addEvent();
    const { worker, clock } = makeWorker();

    expect(await worker.drain()).toBe(0);
    const failed = await eventRow(id);
    expect(failed.stato).toBe('da_inviare');
    expect(failed.tentativi).toBe(1);
    expect(failed.ultimo_errore).toContain('500');
    expect(failed.prossimo_tentativo).toBe(new Date(T0.getTime() + 10_000).toISOString());

    expect(await worker.drain()).toBe(0); // not due yet
    expect(crm.received).toHaveLength(1);

    clock.advance(10_000);
    expect(await worker.drain()).toBe(1);
    expect(crm.received).toHaveLength(2);
    expect((await eventRow(id)).stato).toBe('inviato');
    clock.advance(3_600_000);
    expect(await worker.drain()).toBe(0);
    expect(crm.received).toHaveLength(2);
  });

  it('treats a redirect as a failure and does not follow it', async () => {
    crm.handler = (_req, res) => res.writeHead(302, { Location: '/elsewhere' }).end();
    const id = await addEvent();
    const { worker } = makeWorker();
    await worker.drain();
    const row = await eventRow(id);
    expect(row.stato).toBe('da_inviare');
    expect(row.tentativi).toBe(1);
    expect(row.ultimo_errore).toMatch(/redirect/);
    expect(crm.received).toHaveLength(1);
  });

  it('treats a response slower than the timeout as a failure', async () => {
    crm.handler = (_req, res) => {
      setTimeout(() => res.writeHead(200).end(), 500).unref();
    };
    const id = await addEvent();
    const { worker } = makeWorker(fakeClock(T0), 50);
    await worker.drain();
    const row = await eventRow(id);
    expect(row.stato).toBe('da_inviare');
    expect(row.ultimo_errore).toBe('timeout');
    expect(row.prossimo_tentativo).not.toBeNull();
  });

  it('applies the backoff schedule 10s, 60s, 300s, 1800s, then 3600s', async () => {
    crm.handler = (_req, res) => res.writeHead(503).end();
    const id = await addEvent();
    const { worker, clock } = makeWorker();
    const waits: number[] = [];
    for (let i = 0; i < 6; i += 1) {
      await worker.drain();
      const row = await eventRow(id);
      const wait = Date.parse(row.prossimo_tentativo ?? '') - clock.now().getTime();
      waits.push(wait / 1000);
      clock.advance(wait);
    }
    expect(waits).toEqual([10, 60, 300, 1800, 3600, 3600]);
  });

  it('gives up 24 hours after the first failed attempt: stato errore and one anomaly', async () => {
    crm.handler = (_req, res) => res.writeHead(500).end();
    const stale = await addEvent();
    const { worker, clock } = makeWorker();

    await worker.drain();
    const first = await eventRow(stale);
    expect(first.stato).toBe('da_inviare');
    expect(first.primo_fallimento_il).toBe(T0.toISOString());

    clock.advance(23 * 3_600_000);
    await worker.drain();
    expect((await eventRow(stale)).stato).toBe('da_inviare');
    expect((await eventRow(stale)).primo_fallimento_il).toBe(T0.toISOString());

    clock.advance(2 * 3_600_000);
    const fresh = await addEvent();
    await worker.drain();

    const row = await eventRow(stale);
    expect(row.stato).toBe('errore');
    expect(row.ultimo_errore).toContain('500');
    expect((await eventRow(fresh)).stato).toBe('da_inviare');
    const anomalies = await db
      .selectFrom('ANOMALIA')
      .selectAll()
      .where('tipo', '=', 'AVVISO_CRM_NON_CONSEGNATO')
      .execute();
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]?.id_sede).toBe(siteId);
    expect(anomalies[0]?.descrizione).toContain(String(stale));
    clock.advance(1_000);
    await worker.drain();
    expect(await db.selectFrom('ANOMALIA').select('id_anomalia').execute()).toHaveLength(1);
  });

  it('does not give up an old event at its first failed attempt', async () => {
    crm.handler = (_req, res) => res.writeHead(500).end();
    const old = new Date(T0.getTime() - 72 * 3_600_000).toISOString();
    const id = await addEvent({ creato_il: old });
    const { worker, clock } = makeWorker();

    await worker.drain();

    const row = await eventRow(id);
    expect(row.stato).toBe('da_inviare');
    expect(row.tentativi).toBe(1);
    expect(await db.selectFrom('ANOMALIA').select('id_anomalia').execute()).toHaveLength(0);

    clock.advance(10_000);
    crm.handler = (_req, res) => res.writeHead(200).end();
    expect(await worker.drain()).toBe(1);
    expect((await eventRow(id)).stato).toBe('inviato');
  });

  it('opens a single summary anomaly per drain round after a long outage', async () => {
    crm.handler = (_req, res) => res.writeHead(500).end();
    const ids: number[] = [];
    for (let i = 0; i < 12; i += 1) ids.push(await addEvent());
    const longAgo = new Date(T0.getTime() - 30 * 3_600_000).toISOString();
    await db.updateTable('OUTBOX_EVENTO').set({ primo_fallimento_il: longAgo }).execute();
    const { worker } = makeWorker();

    await worker.drain();

    const states = await db.selectFrom('OUTBOX_EVENTO').select('stato').execute();
    expect(states.every((row) => row.stato === 'errore')).toBe(true);
    const anomalies = await db
      .selectFrom('ANOMALIA')
      .selectAll()
      .where('tipo', '=', 'AVVISO_CRM_NON_CONSEGNATO')
      .execute();
    expect(anomalies).toHaveLength(1);
    expect(anomalies[0]?.descrizione).toContain('12 eventi');
    expect(anomalies[0]?.descrizione).toContain(String(ids[0]));
    expect(anomalies[0]?.descrizione).toContain(String(ids[11]));
  });

  it('wake() after stop() does nothing', async () => {
    const { worker } = makeWorker();
    worker.start();
    await worker.stop();
    const id = await addEvent();
    worker.wake();
    await new Promise((r) => setTimeout(r, 100));
    expect(crm.received).toHaveLength(0);
    expect((await eventRow(id)).stato).toBe('da_inviare');
  });

  it('sends in id order and stops at the first failure', async () => {
    crm.handler = (_req, res, n) => res.writeHead(n === 2 ? 500 : 200).end();
    const ids = [await addEvent(), await addEvent(), await addEvent()];
    const { worker, clock } = makeWorker();

    expect(await worker.drain()).toBe(1);
    expect(crm.received.map((r) => JSON.parse(r.body).id)).toEqual([ids[0], ids[1]]);
    expect((await eventRow(ids[2] as number)).stato).toBe('da_inviare');

    clock.advance(10_000);
    expect(await worker.drain()).toBe(2);
    expect(crm.received.map((r) => JSON.parse(r.body).id)).toEqual([
      ids[0],
      ids[1],
      ids[1],
      ids[2],
    ]);
  });

  it('never runs two drains at once', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    crm.handler = (_req, res) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      setTimeout(() => {
        inFlight -= 1;
        res.writeHead(200).end();
      }, 30);
    };
    await addEvent();
    await addEvent();
    const { worker } = makeWorker();
    await Promise.all([worker.drain(), worker.drain(), worker.drain()]);
    expect(maxInFlight).toBe(1);
    expect(crm.received).toHaveLength(2);
  });

  it('wake() delivers a new event well before the polling interval', async () => {
    const { worker } = makeWorker();
    worker.start();
    await worker.drain();
    const id = await addEvent();
    worker.wake();
    const deadline = Date.now() + 1_000;
    while (Date.now() < deadline && (await eventRow(id)).stato !== 'inviato') {
      await new Promise((r) => setTimeout(r, 10));
    }
    await worker.stop();
    expect((await eventRow(id)).stato).toBe('inviato');
  });

  it('stop() waits for the drain in flight', async () => {
    crm.handler = (_req, res) => {
      setTimeout(() => res.writeHead(200).end(), 100);
    };
    const id = await addEvent();
    const { worker } = makeWorker();
    worker.start();
    worker.wake();
    await new Promise((r) => setTimeout(r, 30));
    await worker.stop();
    expect((await eventRow(id)).stato).toBe('inviato');
  });
});
