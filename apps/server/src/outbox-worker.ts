import { createHmac } from 'node:crypto';
import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import { openAnomaly, STOCK_CHANGED_EVENT } from '@nbwms/domain';
import { type Kysely, type Selectable, sql, type Transaction } from 'kysely';
import { ConfigError, type ServerConfig } from './config.js';

// Outbox worker (design §Scelte tecniche "Outbox", "Firma avvisi"): delivers OUTBOX_EVENTO rows to
// the CRM webhook, in id order, signed with HMAC-SHA256. Events are absolute snapshots, so
// before sending, older due snapshots of the same (article, site) are discarded ('scartato').
// Strict order: nothing is sent while the oldest pending event waits for its retry. No transaction is ever held open across
// the network call: read the due batch, send, then update each row in its own short transaction.

export type Clock = { now(): Date };
export type FetchImpl = typeof fetch;
export type WorkerOptions = { pollMs?: number; onError?: (error: unknown) => void };

export const POLL_INTERVAL_MS = 5_000;
export const BATCH_SIZE = 100;
export const GIVE_UP_AFTER_MS = 24 * 3_600_000;
const MAX_ERROR_LENGTH = 500;
/** Sent and discarded events are kept this long, then purged by the nightly job. */
export const OUTBOX_RETENTION_DAYS = 30;
const PURGE_CHUNK = 5_000;
const DAY_MS = 86_400_000;
/** Wait after failure n (1-based); the last value repeats. */
const BACKOFF_SECONDS = [10, 60, 300, 1_800, 3_600] as const;
const ANOMALY_TYPE = 'AVVISO_CRM_NON_CONSEGNATO';
const ANOMALY_CONTEXT = 'outbox';

const systemClock: Clock = { now: () => new Date() };

/** `sha256=` + hex HMAC-SHA256(secret, `${timestamp}.${body}`), the value of X-NBWMS-Firma. */
export function signPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

/** A webhook URL without a signing secret is a configuration error: nothing goes out unsigned. */
export function assertWebhookSecret(config: Pick<ServerConfig, 'crm'>): void {
  const { webhookUrl, webhookSecret } = config.crm;
  if (webhookUrl !== undefined && (webhookSecret === undefined || webhookSecret === '')) {
    throw new ConfigError(
      'Il webhook CRM è configurato ma manca il segreto di firma (NBWMS_CRM_WEBHOOK_SECRET): gli avvisi non vengono mai inviati senza firma.',
    );
  }
}

type OutboxRow = Selectable<DB['OUTBOX_EVENTO']>;
type GivenUp = { event: OutboxRow; reason: string };

export class OutboxWorker {
  private running: Promise<number> | null = null;
  private rerun = false;
  private timer: NodeJS.Timeout | undefined;
  private started = false;
  private stopped = false;
  private readonly pollMs: number;
  private readonly onError: (error: unknown) => void;
  // Explicit fields: parameter properties are not erasable syntax (Node type stripping).
  private readonly db: Kysely<DB>;
  private readonly config: Pick<ServerConfig, 'crm'>;
  private readonly clock: Clock;
  private readonly fetchImpl: FetchImpl;

  constructor(
    db: Kysely<DB>,
    config: Pick<ServerConfig, 'crm'>,
    clock: Clock = systemClock,
    fetchImpl: FetchImpl = fetch,
    options: WorkerOptions = {},
  ) {
    this.db = db;
    this.config = config;
    this.clock = clock;
    this.fetchImpl = fetchImpl;
    assertWebhookSecret(config);
    this.pollMs = options.pollMs ?? POLL_INTERVAL_MS;
    this.onError = options.onError ?? (() => {});
  }

  /** Starts polling; also drains once right away. */
  start(): void {
    if (this.started) return;
    this.started = true;
    this.stopped = false;
    this.timer = setInterval(() => this.wake(), this.pollMs);
    this.timer.unref();
    this.wake();
  }

  /** Requests an immediate drain, coalesced with any drain already running; no-op unless started. */
  wake(): void {
    if (!this.started) return;
    this.drain().catch(this.onError);
  }

  /** Stops polling and waits for the drain in flight. */
  async stop(): Promise<void> {
    this.started = false;
    this.stopped = true;
    clearInterval(this.timer);
    this.timer = undefined;
    await this.running?.catch(() => {});
  }

  /** Sends due events; resolves with the number delivered. Never runs two drains at once. */
  drain(): Promise<number> {
    if (this.running !== null) {
      this.rerun = true;
      return this.running;
    }
    const run = this.drainLoop().finally(() => {
      this.running = null;
    });
    this.running = run;
    return run;
  }

  private async drainLoop(): Promise<number> {
    let delivered = 0;
    for (;;) {
      this.rerun = false;
      const batch = await this.drainBatch();
      delivered += batch.delivered;
      // A full batch means more may be due: go on at once instead of waiting for the next poll.
      if (batch.full && !this.stopped) continue;
      if (this.rerun && this.started) continue;
      return delivered;
    }
  }

  /** Coalesces, then sends the due events in id order until the first failure. */
  private async drainBatch(): Promise<{ delivered: number; full: boolean }> {
    const now = this.clock.now().toISOString();
    await this.discardSupersededSnapshots(now);
    const { webhookUrl, webhookSecret } = this.config.crm;
    if (webhookUrl === undefined || webhookSecret === undefined) {
      return { delivered: 0, full: false };
    }
    const pending = await this.db
      .selectFrom('OUTBOX_EVENTO')
      .selectAll()
      .where('stato', '=', 'da_inviare')
      .orderBy('id_evento')
      .limit(BATCH_SIZE)
      .execute();
    // Strict order: the first event not due yet (waiting for its retry) holds back every later one.
    const waiting = pending.findIndex(
      (e) => e.prossimo_tentativo !== null && e.prossimo_tentativo > now,
    );
    const due = waiting === -1 ? pending : pending.slice(0, waiting);

    let delivered = 0;
    let interrupted = false;
    const givenUp: GivenUp[] = [];
    let failure: { error: unknown } | undefined;
    try {
      for (const event of due) {
        if (this.stopped) break; // shutdown: the rest stays 'da_inviare' for the next start
        const reason = await this.send(event, webhookUrl, webhookSecret);
        if (reason === null) {
          await this.markSent(event);
          delivered += 1;
          continue;
        }
        const abandoned = await this.markFailed(event, reason);
        if (abandoned === null) {
          interrupted = true; // keep CRM ordering: later events wait for this one
          break;
        }
        givenUp.push(abandoned);
      }
    } catch (error) {
      failure = { error };
    }
    try {
      await this.abandon(givenUp);
    } catch (error) {
      if (failure === undefined) failure = { error };
      else this.onError(error); // the first error is the one thrown; do not lose this one
    }
    if (failure !== undefined) throw failure.error;
    return { delivered, full: !interrupted && waiting === -1 && pending.length === BATCH_SIZE };
  }

  /**
   * Events are absolute snapshots: of the due `stock.cambiato` events of one (article, site)
   * only the newest is worth sending. The older ones become 'scartato', and the survivor
   * inherits the oldest `primo_fallimento_il` and the highest attempt count of its group, so the
   * 24 h give-up measures how long the CRM has been unreachable for the pair, not for one event.
   * Rows with a malformed payload are left alone (`json_valid`): they cannot block the queue.
   */
  private async discardSupersededSnapshots(now: string): Promise<void> {
    const due = (alias: string) =>
      sql.raw(
        `${alias}.stato = 'da_inviare' AND ${alias}.tipo = '${STOCK_CHANGED_EVENT}' AND json_valid(${alias}.payload) AND (${alias}.prossimo_tentativo IS NULL OR ${alias}.prossimo_tentativo <= '${now}')`,
      );
    const pair = (alias: string) =>
      sql.raw(
        `CASE WHEN json_valid(${alias}.payload) THEN json_extract(${alias}.payload, '$.id_articolo') || ':' || json_extract(${alias}.payload, '$.id_sede') END`,
      );
    await this.db.transaction().execute(async (trx) => {
      await sql`
        UPDATE OUTBOX_EVENTO AS s SET
          primo_fallimento_il = (SELECT MIN(g.primo_fallimento_il) FROM OUTBOX_EVENTO g
                                  WHERE ${due('g')} AND ${pair('g')} = ${pair('s')}),
          tentativi = (SELECT MAX(g.tentativi) FROM OUTBOX_EVENTO g
                        WHERE ${due('g')} AND ${pair('g')} = ${pair('s')})
         WHERE ${due('s')} AND ${pair('s')} IS NOT NULL
           AND s.id_evento = (SELECT MAX(g.id_evento) FROM OUTBOX_EVENTO g
                               WHERE ${due('g')} AND ${pair('g')} = ${pair('s')})
           AND EXISTS (SELECT 1 FROM OUTBOX_EVENTO g
                        WHERE ${due('g')} AND ${pair('g')} = ${pair('s')}
                          AND g.id_evento < s.id_evento)`.execute(trx);
      await sql`
        UPDATE OUTBOX_EVENTO AS s SET stato = 'scartato'
         WHERE ${due('s')} AND ${pair('s')} IS NOT NULL
           AND s.id_evento < (SELECT MAX(g.id_evento) FROM OUTBOX_EVENTO g
                               WHERE ${due('g')} AND ${pair('g')} = ${pair('s')})`.execute(trx);
    });
  }

  /** Returns null on success, otherwise a short failure reason (never contains the secret). */
  private async send(event: OutboxRow, url: string, secret: string): Promise<string | null> {
    let body: string;
    try {
      body = JSON.stringify({
        id: event.id_evento,
        sequenza: event.id_evento,
        tipo: event.tipo,
        creato_il: event.creato_il,
        dati: JSON.parse(event.payload) as unknown,
      });
    } catch {
      return 'payload non valido'; // a corrupted row is retried, then given up: it never blocks
    }
    const timestamp = Math.floor(this.clock.now().getTime() / 1000);
    try {
      const response = await this.fetchImpl(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(this.config.crm.timeoutMs),
        headers: {
          'Content-Type': 'application/json',
          'X-NBWMS-Evento': String(event.id_evento),
          'X-NBWMS-Timestamp': String(timestamp),
          'X-NBWMS-Firma': signPayload(secret, timestamp, body),
        },
        body,
      });
      await response.body?.cancel().catch(() => {});
      if (response.status >= 200 && response.status < 300) return null;
      if (response.status >= 300 && response.status < 400) {
        return `redirect (HTTP ${response.status})`;
      }
      return `HTTP ${response.status}`;
    } catch (error) {
      return describeError(error, secret);
    }
  }

  private async markSent(event: OutboxRow): Promise<void> {
    await this.db
      .updateTable('OUTBOX_EVENTO')
      .set({ stato: 'inviato', inviato_il: this.clock.now().toISOString(), ultimo_errore: null })
      .where('id_evento', '=', event.id_evento)
      .where('stato', '=', 'da_inviare')
      .execute();
  }

  /**
   * Records the failure. Returns the event to give up (the 24 h window since its first failed
   * attempt is over; flushed by `abandon` at the end of the round), otherwise null.
   */
  private async markFailed(event: OutboxRow, reason: string): Promise<GivenUp | null> {
    const now = this.clock.now();
    const tentativi = event.tentativi + 1;
    const primoFallimento = event.primo_fallimento_il ?? now.toISOString();
    if (now.getTime() - Date.parse(primoFallimento) > GIVE_UP_AFTER_MS) {
      await this.db
        .updateTable('OUTBOX_EVENTO')
        .set({ tentativi, ultimo_errore: reason })
        .where('id_evento', '=', event.id_evento)
        .where('stato', '=', 'da_inviare')
        .execute();
      return { event, reason };
    }
    const wait = BACKOFF_SECONDS[Math.min(tentativi, BACKOFF_SECONDS.length) - 1] as number;
    await this.db
      .updateTable('OUTBOX_EVENTO')
      .set({
        tentativi,
        ultimo_errore: reason,
        primo_fallimento_il: primoFallimento,
        prossimo_tentativo: new Date(now.getTime() + wait * 1000).toISOString(),
      })
      .where('id_evento', '=', event.id_evento)
      .where('stato', '=', 'da_inviare')
      .execute();
    return null;
  }

  /** Marks the events as errore and opens ONE summary anomaly, in a single transaction. */
  private async abandon(givenUp: readonly GivenUp[]): Promise<void> {
    const first = givenUp[0];
    const last = givenUp[givenUp.length - 1];
    if (first === undefined || last === undefined) return;
    await this.db.transaction().execute(async (trx) => {
      await trx
        .updateTable('OUTBOX_EVENTO')
        .set({ stato: 'errore', prossimo_tentativo: null })
        .where(
          'id_evento',
          'in',
          givenUp.map((item) => item.event.id_evento),
        )
        .where('stato', '=', 'da_inviare')
        .execute();
      const user = await trx
        .selectFrom('UTENTE')
        .select('id_utente')
        .where('email', '=', SYSTEM_USER_EMAIL)
        .executeTakeFirstOrThrow();
      const idSede = await siteOf(trx, givenUp);
      const range =
        givenUp.length === 1
          ? `evento ${first.event.id_evento}`
          : `${givenUp.length} eventi (id da ${first.event.id_evento} a ${last.event.id_evento})`;
      await openAnomaly(trx, {
        tipo: ANOMALY_TYPE,
        contesto: ANOMALY_CONTEXT,
        idSede,
        idUtente: user.id_utente,
        descrizione: `Avviso CRM non consegnato: ${range} abbandonat${givenUp.length === 1 ? 'o' : 'i'} dopo oltre 24 ore di tentativi falliti. Ultimo errore: ${last.reason}`,
      });
    });
  }
}

/** Site of the first given-up event with a readable payload, else the first site. */
async function siteOf(trx: Transaction<DB>, givenUp: readonly GivenUp[]): Promise<number> {
  for (const { event } of givenUp) {
    try {
      const { id_sede: idSede } = JSON.parse(event.payload) as { id_sede?: unknown };
      if (typeof idSede === 'number') return idSede;
    } catch {
      // corrupted payload: try the next event
    }
  }
  const site = await trx
    .selectFrom('SEDE')
    .select('id_sede')
    .orderBy('id_sede')
    .executeTakeFirstOrThrow();
  return site.id_sede;
}

function describeError(error: unknown, secret: string): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
  const message = error instanceof Error ? error.message : String(error);
  const text = cause === '' ? message : `${message}: ${cause}`;
  return text.split(secret).join('***').slice(0, MAX_ERROR_LENGTH);
}

/**
 * Nightly cleanup: deletes `inviato` and `scartato` events older than 30 days (`errore` and
 * pending events are never touched). Returns the number of deleted rows.
 */
export async function purgeOutbox(db: Kysely<DB>, now: Date = new Date()): Promise<number> {
  const limit = new Date(now.getTime() - OUTBOX_RETENTION_DAYS * DAY_MS).toISOString();
  let total = 0;
  for (;;) {
    const result = await sql`
      DELETE FROM OUTBOX_EVENTO WHERE id_evento IN (
        SELECT id_evento FROM OUTBOX_EVENTO
         WHERE stato IN ('inviato', 'scartato') AND COALESCE(inviato_il, creato_il) < ${limit}
         LIMIT ${PURGE_CHUNK})`.execute(db);
    const removed = Number(result.numAffectedRows ?? 0);
    total += removed;
    if (removed < PURGE_CHUNK) return total;
  }
}
