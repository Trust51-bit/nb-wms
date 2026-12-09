import { reverseMovementSchema } from '@nbwms/shared';
import { defineCommand } from '../engine.js';
import { loadReversibleMovement } from '../ledger/reversal.js';
import { inverseOf } from '../ledger/rules.js';
import { writeMovement } from './movement.js';

export type ReverseResult = { id_movimento: number; id_movimento_stornato: number };

/**
 * Total reversal of a movement (R-20, design §Precisazioni 2): one opposite movement linked
 * by id_movimento_stornato, motivo as note. The ledger re-checks that it is the exact inverse
 * and applies R-21, so missing goods give SALDO_INSUFFICIENTE. C-29 check afterwards.
 */
export const ReverseMovement = defineCommand({
  name: 'ReverseMovement',
  schema: reverseMovementSchema,
  run: async (trx, input, ctx) => {
    const original = await loadReversibleMovement(trx, input.id_movimento);
    const outcome = await writeMovement(
      trx,
      ctx,
      { ...inverseOf(original), idMovimentoStornato: input.id_movimento, nota: input.motivo },
      { checkReservations: true },
    );
    const result: ReverseResult = {
      ...outcome.result,
      id_movimento_stornato: input.id_movimento,
    };
    return { ...outcome, result };
  },
});
