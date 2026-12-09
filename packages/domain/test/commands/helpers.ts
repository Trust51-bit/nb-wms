import { type Actor, DomainError } from '@nbwms/shared';
import { type CommandDef, executeCommand } from '../../src/index.js';
import type { Fixture } from '../fixtures.js';

let keyCounter = 0;

/** Runs a command through the engine with a fresh idempotency key. */
export function run<I, O>(fx: Fixture, actor: Actor, def: CommandDef<I, O>, input: unknown) {
  keyCounter += 1;
  return executeCommand(
    { db: fx.db, actor, origin: 'ui', idempotencyKey: `test-${keyCounter}` },
    def,
    input,
  );
}

/** Awaits a promise expected to fail and returns the DomainError. */
export async function failure(promise: Promise<unknown>): Promise<DomainError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof DomainError) return error;
    throw error;
  }
  throw new Error('Expected a DomainError, the command succeeded');
}

export async function movement(fx: Fixture, idMovimento: number) {
  return fx.db
    .selectFrom('MOVIMENTO_STOCK')
    .selectAll()
    .where('id_movimento', '=', idMovimento)
    .executeTakeFirstOrThrow();
}

export async function anomalies(fx: Fixture, tipo: string) {
  return fx.db.selectFrom('ANOMALIA').selectAll().where('tipo', '=', tipo).execute();
}

export async function availability(fx: Fixture, idArticolo: number, idSede: number) {
  return fx.db
    .selectFrom('V_DISPONIBILITA')
    .selectAll()
    .where('id_articolo', '=', idArticolo)
    .where('id_sede', '=', idSede)
    .executeTakeFirst();
}

export async function stockEvents(fx: Fixture): Promise<number> {
  const row = await fx.db
    .selectFrom('OUTBOX_EVENTO')
    .select((eb) => eb.fn.countAll<number>().as('n'))
    .where('tipo', '=', 'stock.cambiato')
    .executeTakeFirstOrThrow();
  return row.n;
}
