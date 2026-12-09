import type { DB } from '@nbwms/db';
import { roundQty } from '@nbwms/shared';
import type { Transaction } from 'kysely';
import type { StockPair } from './ledger/write.js';

// Outbox events are written in the same transaction as the change they announce, so a
// rollback discards them too. The delivery worker adds `sequenza` (= id_evento) when sending.

export const STOCK_CHANGED_EVENT = 'stock.cambiato';

/** Absolute availability snapshot of one (article, site) pair, as in V_DISPONIBILITA. */
export type StockChangedPayload = {
  id_articolo: number;
  id_sede: number;
  fisica: number;
  in_controllo: number;
  bloccata: number;
  disponibile: number;
  riservata: number;
  libera: number;
  aggiornato_il: string;
};

/** Enqueues one `stock.cambiato` event per distinct pair with the final view values. */
export async function enqueueStockChanged(
  trx: Transaction<DB>,
  pairs: readonly StockPair[],
): Promise<void> {
  const aggiornato_il = new Date().toISOString();
  for (const pair of distinct(pairs)) {
    const payload = await readAvailability(trx, pair, aggiornato_il);
    await trx
      .insertInto('OUTBOX_EVENTO')
      .values({ tipo: STOCK_CHANGED_EVENT, payload: JSON.stringify(payload) })
      .execute();
  }
}

async function readAvailability(
  trx: Transaction<DB>,
  pair: StockPair,
  aggiornato_il: string,
): Promise<StockChangedPayload> {
  const row = await trx
    .selectFrom('V_DISPONIBILITA')
    .select(['fisica', 'in_controllo', 'bloccata', 'disponibile', 'riservata', 'libera'])
    .where('id_articolo', '=', pair.idArticolo)
    .where('id_sede', '=', pair.idSede)
    .executeTakeFirst();
  // A pair absent from the view (e.g. only transit stock, or all rows deleted) reads as zero.
  const qty = (value: number | null | undefined): number => roundQty(value ?? 0);
  return {
    id_articolo: pair.idArticolo,
    id_sede: pair.idSede,
    fisica: qty(row?.fisica),
    in_controllo: qty(row?.in_controllo),
    bloccata: qty(row?.bloccata),
    disponibile: qty(row?.disponibile),
    riservata: qty(row?.riservata),
    libera: qty(row?.libera),
    aggiornato_il,
  };
}

function distinct(pairs: readonly StockPair[]): StockPair[] {
  const byKey = new Map(pairs.map((pair) => [`${pair.idArticolo}:${pair.idSede}`, pair]));
  return [...byKey.values()];
}
