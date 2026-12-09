import type { DB } from '@nbwms/db';
import type { Transaction } from 'kysely';
import type { CommandContext, CommandOutcome } from '../engine.js';
import type { MovementInput } from '../ledger/rules.js';
import { applyMovements, type LedgerContext } from '../ledger/write.js';
import { checkUncoveredReservations } from './uncovered.js';

// Shared steps of the commands that write exactly one stock movement.

export type MovementResult = { id_movimento: number };

type WriteOptions = {
  /** C-29: look for reservations left uncovered by the movement. */
  checkReservations?: boolean;
};

export function ledgerContext(ctx: CommandContext): LedgerContext {
  return { actor: ctx.actor, origin: ctx.origin, idempotencyKey: ctx.idempotencyKey };
}

/** `{ idUnitaProdotto }` when the input names a serial unit, otherwise nothing. */
export function unitOf(input: { id_unita_prodotto?: number | undefined }): {
  idUnitaProdotto?: number;
} {
  return input.id_unita_prodotto === undefined ? {} : { idUnitaProdotto: input.id_unita_prodotto };
}

/** Writes one movement through the ledger and builds the command outcome with its audit. */
export async function writeMovement(
  trx: Transaction<DB>,
  ctx: CommandContext,
  movement: MovementInput,
  options: WriteOptions = {},
): Promise<CommandOutcome<MovementResult>> {
  const { movementIds, touched } = await applyMovements(trx, ledgerContext(ctx), [movement]);
  const idMovimento = movementIds[0];
  if (idMovimento === undefined) throw new Error('Ledger invariant: one movement was written');
  if (options.checkReservations === true) {
    await checkUncoveredReservations(trx, touched, ctx.actor.userId);
  }
  const dopo = await trx
    .selectFrom('MOVIMENTO_STOCK')
    .selectAll()
    .where('id_movimento', '=', idMovimento)
    .executeTakeFirstOrThrow();
  return {
    result: { id_movimento: idMovimento },
    audit: { entita: 'MOVIMENTO_STOCK', idEntita: idMovimento, dopo },
    touched,
  };
}
