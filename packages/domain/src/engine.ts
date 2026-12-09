import { createHash } from 'node:crypto';
import type { DB } from '@nbwms/db';
import {
  type Actor,
  type CommandName,
  canExecute,
  DomainError,
  type Origin,
  type z,
} from '@nbwms/shared';
import type { Kysely, Transaction } from 'kysely';
import type { StockPair } from './ledger/write.js';
import { enqueueStockChanged } from './outbox.js';

// Every write goes through executeCommand (M1 design, "Forma di un comando"):
// validate → permissions → BEGIN IMMEDIATE → idempotency lookup → rules and ledger →
// audit and outbox → saved result → commit → wake the outbox worker (onCommitted).

export type CommandContext = {
  db: Kysely<DB>;
  actor: Actor;
  origin: Origin;
  idempotencyKey: string;
  ip?: string;
  /** Called once after a successful commit (never on rollback or idempotent replay). */
  onCommitted?: () => void;
};

/** What a command tells the engine to audit (R-38); `prima`/`dopo` must be JSON-serializable. */
export type AuditInfo = {
  entita?: string | undefined;
  idEntita?: number | undefined;
  prima?: unknown;
  dopo?: unknown;
};

export type CommandOutcome<O> = {
  /** Returned to the caller and stored as JSON for replays (R-36): must be JSON-serializable. */
  result: O;
  audit: AuditInfo;
  /** Pairs whose stock changed: one `stock.cambiato` event each. */
  touched?: StockPair[];
};

export type CommandDef<I, O> = {
  readonly name: CommandName;
  readonly schema: z.ZodType<I>;
  /** Runs inside the transaction: use `trx`, never `ctx.db`. */
  readonly run: (trx: Transaction<DB>, input: I, ctx: CommandContext) => Promise<CommandOutcome<O>>;
};

/** Field key used when a validation issue concerns the whole input. */
const INPUT_FIELD = 'input';
const IDEMPOTENCY_FIELD = 'chiave_idempotenza';

export function defineCommand<I, O>(def: CommandDef<I, O>): CommandDef<I, O> {
  return def;
}

/** Executes a command once per idempotency key; a replay returns the stored result. */
export async function executeCommand<I, O>(
  ctx: CommandContext,
  def: CommandDef<I, O>,
  rawInput: unknown,
): Promise<O> {
  // Permission first: a caller without the right must not learn anything about the schema.
  assertCanExecute(ctx.actor, def.name);
  checkIdempotencyKey(ctx.idempotencyKey);
  const input = parseInput(def.schema, rawInput);
  const fingerprint = fingerprintOf(input);
  const run = await ctx.db
    .transaction()
    .execute((trx) => runOnce(trx, ctx, def, input, fingerprint));
  if (run.executed) ctx.onCommitted?.();
  return run.result;
}

async function runOnce<I, O>(
  trx: Transaction<DB>,
  ctx: CommandContext,
  def: CommandDef<I, O>,
  input: I,
  fingerprint: string,
): Promise<{ executed: boolean; result: O }> {
  const stored = await findStoredResult(trx, ctx.idempotencyKey);
  if (stored !== undefined) {
    return { executed: false, result: replay<O>(stored, def.name, fingerprint) };
  }
  const outcome = await def.run(trx, input, ctx);
  await writeAudit(trx, ctx, def.name, outcome.audit);
  if (outcome.touched !== undefined) await enqueueStockChanged(trx, outcome.touched);
  await saveResult(trx, ctx, def.name, fingerprint, outcome.result);
  return { executed: true, result: outcome.result };
}

function checkIdempotencyKey(key: string): void {
  if (key.trim() !== '') return;
  throw new DomainError('ERRORE_VALIDAZIONE', 'Manca la chiave di idempotenza.', {
    fields: { [IDEMPOTENCY_FIELD]: 'Chiave di idempotenza obbligatoria' },
  });
}

function parseInput<I>(schema: z.ZodType<I>, rawInput: unknown): I {
  const parsed = schema.safeParse(rawInput);
  if (parsed.success) return parsed.data;
  throw new DomainError('ERRORE_VALIDAZIONE', 'Dati non validi: controlla i campi indicati.', {
    fields: fieldMessages(parsed.error.issues),
  });
}

/** One Italian message per dotted field path; the first issue on a field wins. */
function fieldMessages(
  issues: ReadonlyArray<{ path: readonly PropertyKey[]; message: string }>,
): Record<string, string> {
  const entries = issues.map((issue) => {
    const path = issue.path.map(String).join('.');
    return [path === '' ? INPUT_FIELD : path, issue.message] as const;
  });
  return Object.fromEntries(entries.toReversed());
}

/** Throws NON_AUTORIZZATO unless the actor may run the command. */
export function assertCanExecute(actor: Actor, command: CommandName): void {
  if (canExecute(actor, command)) return;
  throw new DomainError('NON_AUTORIZZATO', 'Non hai i permessi per eseguire questa operazione.', {
    details: { comando: command },
  });
}

/** SHA-256 of the canonical JSON (object keys sorted) of the validated input. */
function fingerprintOf(input: unknown): string {
  return createHash('sha256')
    .update(JSON.stringify(canonical(input)) ?? 'null')
    .digest('hex');
}

function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (!isPlainObject(value)) return value;
  const keys = Object.keys(value)
    .filter((key) => value[key] !== undefined)
    .sort();
  return Object.fromEntries(keys.map((key) => [key, canonical(value[key])]));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

type StoredResult = { comando: string; impronta_input: string; esito: string };

async function findStoredResult(
  trx: Transaction<DB>,
  key: string,
): Promise<StoredResult | undefined> {
  return trx
    .selectFrom('COMANDO_ESEGUITO')
    .select(['comando', 'impronta_input', 'esito'])
    .where('chiave_idempotenza', '=', key)
    .executeTakeFirst();
}

/** R-36: same key, command and input → stored result; anything else is a reused key. */
function replay<O>(stored: StoredResult, command: CommandName, fingerprint: string): O {
  if (stored.comando === command && stored.impronta_input === fingerprint) {
    return JSON.parse(stored.esito) as O;
  }
  throw new DomainError(
    'CHIAVE_IDEMPOTENZA_RIUSATA',
    'La chiave di idempotenza è già stata usata per una richiesta diversa.',
    { details: { comando_salvato: stored.comando } },
  );
}

async function saveResult(
  trx: Transaction<DB>,
  ctx: CommandContext,
  command: CommandName,
  fingerprint: string,
  result: unknown,
): Promise<void> {
  await trx
    .insertInto('COMANDO_ESEGUITO')
    .values({
      chiave_idempotenza: ctx.idempotencyKey,
      comando: command,
      impronta_input: fingerprint,
      esito: toJson(result) ?? 'null',
      id_utente: ctx.actor.userId,
    })
    .execute();
}

async function writeAudit(
  trx: Transaction<DB>,
  ctx: CommandContext,
  command: CommandName,
  audit: AuditInfo,
): Promise<void> {
  await trx
    .insertInto('AUDIT_EVENTO')
    .values({
      ...auditActor(ctx.actor),
      azione: command,
      entita: audit.entita ?? null,
      id_entita: audit.idEntita ?? null,
      prima: toJson(audit.prima),
      dopo: toJson(audit.dopo),
      origine: ctx.origin,
      ip: ctx.ip ?? null,
    })
    .execute();
}

function auditActor(actor: Actor): {
  attore_tipo: Actor['kind'];
  id_utente: number;
  id_token: number | null;
} {
  return {
    attore_tipo: actor.kind,
    id_utente: actor.userId,
    id_token: actor.kind === 'integrazione' ? (actor.tokenId ?? null) : null,
  };
}

function toJson(value: unknown): string | null {
  return value === undefined ? null : (JSON.stringify(value) ?? null);
}
