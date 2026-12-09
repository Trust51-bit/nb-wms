import type { DB } from '@nbwms/db';
import { DomainError } from '@nbwms/shared';
import type { Transaction } from 'kysely';
import type { Causale, MovementInput, Stato } from './rules.js';

// R-20: a movement is corrected only by a reversal linked through id_movimento_stornato.
// Design §Precisazioni 2: always total, at most once, never a reversal of a reversal.

/**
 * Loads the movement a reversal points to, as a MovementInput, after checking it may be
 * reversed: it exists (NON_TROVATO), is not a reversal itself (STORNO_DI_STORNO) and has
 * not been reversed yet (GIA_STORNATO).
 */
export async function loadReversibleMovement(
  trx: Transaction<DB>,
  idMovimento: number,
): Promise<MovementInput> {
  const row = await trx
    .selectFrom('MOVIMENTO_STOCK')
    .selectAll()
    .where('id_movimento', '=', idMovimento)
    .executeTakeFirst();
  if (row === undefined) {
    throw new DomainError('NON_TROVATO', 'Movimento non trovato.', {
      details: { id_movimento: idMovimento },
    });
  }
  if (row.id_movimento_stornato !== null) {
    throw new DomainError('STORNO_DI_STORNO', 'Non si può stornare uno storno.', {
      details: { id_movimento: idMovimento, id_movimento_stornato: row.id_movimento_stornato },
    });
  }
  await checkNotReversed(trx, idMovimento);
  return {
    tipo: row.tipo as Causale,
    idArticolo: row.id_articolo,
    quantita: row.quantita,
    ...(row.id_unita_prodotto === null ? {} : { idUnitaProdotto: row.id_unita_prodotto }),
    ...(row.id_ubicazione_da === null ? {} : { idUbicazioneDa: row.id_ubicazione_da }),
    ...(row.id_ubicazione_a === null ? {} : { idUbicazioneA: row.id_ubicazione_a }),
    ...(row.stato_da === null ? {} : { statoDa: row.stato_da as Stato }),
    ...(row.stato_a === null ? {} : { statoA: row.stato_a as Stato }),
  };
}

async function checkNotReversed(trx: Transaction<DB>, idMovimento: number): Promise<void> {
  const reversal = await trx
    .selectFrom('MOVIMENTO_STOCK')
    .select('id_movimento')
    .where('id_movimento_stornato', '=', idMovimento)
    .executeTakeFirst();
  if (reversal === undefined) return;
  throw new DomainError('GIA_STORNATO', 'Il movimento è già stato stornato.', {
    details: { id_movimento: idMovimento, id_storno: reversal.id_movimento },
  });
}
