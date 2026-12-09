import { DomainError, reverseMovementSchema } from '@nbwms/shared';
import { defineCommand } from '../engine.js';
import { loadReversibleMovement } from '../ledger/reversal.js';
import { inverseOf, type MovementInput, needsBlockReason } from '../ledger/rules.js';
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
    const inverse = withBlockReason(inverseOf(original), input.motivo_blocco);
    const outcome = await writeMovement(
      trx,
      ctx,
      { ...inverse, idMovimentoStornato: input.id_movimento, nota: input.motivo },
      { checkReservations: true },
    );
    const result: ReverseResult = {
      ...outcome.result,
      id_movimento_stornato: input.id_movimento,
    };
    return { ...outcome, result };
  },
});

/** Blocked stock always carries a reason: required exactly when the stock goes back to bloccato. */
function withBlockReason(inverse: MovementInput, motivoBlocco: string | undefined): MovementInput {
  const required = needsBlockReason(inverse);
  if (required && motivoBlocco === undefined) {
    throw new DomainError(
      'ERRORE_VALIDAZIONE',
      "Indicare il motivo di blocco: con lo storno la merce torna nello stato 'bloccato'.",
      { fields: { motivo_blocco: 'Motivo di blocco obbligatorio per questo storno' } },
    );
  }
  if (motivoBlocco !== undefined && inverse.statoA !== 'bloccato') {
    throw new DomainError(
      'ERRORE_VALIDAZIONE',
      "Il motivo di blocco non è previsto: con lo storno la merce non torna nello stato 'bloccato'.",
      { fields: { motivo_blocco: 'Non previsto per questo storno' } },
    );
  }
  return motivoBlocco === undefined ? inverse : { ...inverse, motivoBlocco };
}
