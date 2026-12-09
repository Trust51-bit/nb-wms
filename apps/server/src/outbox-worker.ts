import { createHmac } from 'node:crypto';
import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import { openAnomaly } from '@nbwms/domain';
import type { Kysely, Selectable } from 'kysely';
import { ConfigError, type ServerConfig } from './config.js';

// Outbox worker (design §Scelte tecniche "Outbox", "Firma avvisi"): delivers OUTBOX_EVENTO rows to
// the CRM webhook, in id order, signed with HMAC-SHA256. No transaction is ever held open across
// the network call: read the due batch, send, then update each row in its own short transaction.

export type Clock = { now(): Date };
export type FetchImpl = typeof fetch;
export type WorkerOptions = { pollMs?: number; onError?: (error: unknown) => void };

export const POLL_INTERVAL_MS = 5_000;
export const BATCH_SIZE = 100;
export const GIVE_UP_AFTER_MS = 24 * 3_600_000;
const MAX_ERROR_LENGTH = 500;
/** Wait after failure n (1-based); the last value repeats. */
const BACKOFF_SECONDS = [10, 60, 300, 1_800, 3_600] as const;
const ANOMALY_TYPE = 'AVVISO_CRM_NON_CONSEGNATO';
const ANOMALY_CONTEXT = 'outbox';

const systemClock: Clock = { now: () => new Date() };

/** `sha256=` + hex HMAC-SHA256(secret, `${timestamp}.${body}`), the value of X-NBWMS-Firma. */
export function signPayload(secret: string, timestamp: number, body: string): string {
  return `sha256=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

type OutboxRow = Selectable<DB['OUTBOX_EVENTO']>;
type GivenUp = { event: OutboxRow; reason: string };

export class OutboxWorker {
  private running: Promise<number> | null = null;
  private rerun = false;
  private timer: NodeJS.Timeout | undefined;
  private started = false;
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
    const { webhookUrl, webhookSecret } = config.crm;
    if (webhookUrl !== undefined && (webhookSecret === undefined || webhookSecret === '')) {
      throw new ConfigError(
        'Il webhook CRM è configurato ma manca il segreto di firma (NBWMS_CRM_WEBHOOK_SECRET): gli avvisi non vengono mai inviati senza firma.',
      );
    }
    this.pollMs = options.pollMs ?? POLL_INTERVAL_MS;
    this.onError = options.onError ?? (() => {});
  }

  /** Starts polling; also drains once right away. */
  start(): void {
    if (this.started) return;
    this.started = true;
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
    do {
      this.rerun = false;
      delivered += await this.drainBatch();
    } while (this.rerun && this.started);
    return delivered;
  }

  private async drainBatch(): Promise<number> {
    const { webhookUrl, webhookSecret } = this.config.crm;
    if (webhookUrl === undefined || webhookSecret === undefined) return 0;
    const due = await this.db
      .selectFrom('OUTBOX_EVENTO')
      .selectAll()
      .where('stato', '=', 'da_inviare')
      .where((eb) =>
        eb.or([
          eb('prossimo_tentativo', 'is', null),
          eb('prossimo_tentativo', '<=', this.clock.now().toISOString()),
        ]),
      )
      .orderBy('id_evento')
      .limit(BATCH_SIZE)
      .execute();

    let delivered = 0;
    const givenUp: GivenUp[] = [];
    try {
      for (const event of due) {
        const failure = await this.send(event, webhookUrl, webhookSecret);
        if (failure === null) {
          await this.markSent(event);
          delivered += 1;
          continue;
        }
        const abandoned = await this.markFailed(event, failure);
        if (abandoned === null) break; // keep CRM ordering: later events wait for this one
        givenUp.push(abandoned);
      }
    } finally {
      await this.abandon(givenUp);
    }
    return delivered;
  }

  /** Returns null on success, otherwise a short failure reason (never contains the secret). */
  private async send(event: OutboxRow, url: string, secret: string): Promise<string | null> {
    const body = JSON.stringify({
      id: event.id_evento,
      sequenza: event.id_evento,
      tipo: event.tipo,
      creato_il: event.creato_il,
      dati: JSON.parse(event.payload) as unknown,
    });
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
      const payload = JSON.parse(first.event.payload) as { id_sede: number };
      const range =
        givenUp.length === 1
          ? `evento ${first.event.id_evento}`
          : `${givenUp.length} eventi (id da ${first.event.id_evento} a ${last.event.id_evento})`;
      await openAnomaly(trx, {
        tipo: ANOMALY_TYPE,
        contesto: ANOMALY_CONTEXT,
        idSede: payload.id_sede,
        idUtente: user.id_utente,
        descrizione: `Avviso CRM non consegnato: ${range} abbandonat${givenUp.length === 1 ? 'o' : 'i'} dopo oltre 24 ore di tentativi falliti. Ultimo errore: ${last.reason}`,
      });
    });
  }
}

function describeError(error: unknown, secret: string): string {
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return 'timeout';
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause.message : '';
  const message = error instanceof Error ? error.message : String(error);
  const text = cause === '' ? message : `${message}: ${cause}`;
  return text.split(secret).join('***').slice(0, MAX_ERROR_LENGTH);
}
