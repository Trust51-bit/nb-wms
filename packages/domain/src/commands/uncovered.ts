import type { DB } from '@nbwms/db';
import { QTY_TOLERANCE, roundQty } from '@nbwms/shared';
import type { Transaction } from 'kysely';
import { openAnomaly } from '../anomalies.js';
import type { StockPair } from '../ledger/write.js';

// C-29 (design §Precisazioni 8a): commands that reduce available stock are never rejected
// because of reservations. When `disponibile` drops below the active reserved quantity of
// an (article, site) pair, a RISERVA_SCOPERTA anomaly is opened; reservations are untouched.

const ANOMALY_TYPE = 'RISERVA_SCOPERTA';
const ANOMALY_CONTEXT = 'stock';
const MAX_FRACTION_DIGITS = 3;

type Coverage = { disponibile: number; riservata: number; idOrdini: number[] };

/** Opens one RISERVA_SCOPERTA per uncovered pair and returns the new anomaly ids. */
export async function checkUncoveredReservations(
  trx: Transaction<DB>,
  pairs: readonly StockPair[],
  idUtente: number,
): Promise<number[]> {
  const opened: number[] = [];
  for (const pair of pairs) {
    const coverage = await coverageOf(trx, pair);
    const scoperta = roundQty(coverage.riservata - coverage.disponibile);
    if (scoperta <= QTY_TOLERANCE) continue;
    const descrizione = await describe(trx, pair, coverage, scoperta);
    opened.push(
      await openAnomaly(trx, {
        tipo: ANOMALY_TYPE,
        contesto: ANOMALY_CONTEXT,
        idSede: pair.idSede,
        descrizione,
        idUtente,
      }),
    );
  }
  return opened;
}

async function coverageOf(trx: Transaction<DB>, pair: StockPair): Promise<Coverage> {
  const availability = await trx
    .selectFrom('V_DISPONIBILITA')
    .select('disponibile')
    .where('id_articolo', '=', pair.idArticolo)
    .where('id_sede', '=', pair.idSede)
    .executeTakeFirst();
  const reservations = await trx
    .selectFrom('RISERVA')
    .select(['quantita', 'id_ordine_cliente'])
    .where('id_articolo', '=', pair.idArticolo)
    .where('id_sede', '=', pair.idSede)
    .where('stato', '=', 'attiva')
    .execute();
  const riservata = roundQty(reservations.reduce((sum, r) => sum + r.quantita, 0));
  const idOrdini = [...new Set(reservations.flatMap((r) => r.id_ordine_cliente ?? []))];
  return { disponibile: roundQty(availability?.disponibile ?? 0), riservata, idOrdini };
}

async function describe(
  trx: Transaction<DB>,
  pair: StockPair,
  coverage: Coverage,
  scoperta: number,
): Promise<string> {
  const article = await trx
    .selectFrom('ARTICOLO')
    .select('codice')
    .where('id_articolo', '=', pair.idArticolo)
    .executeTakeFirst();
  const site = await trx
    .selectFrom('SEDE')
    .select('nome')
    .where('id_sede', '=', pair.idSede)
    .executeTakeFirst();
  const orders = await describeOrders(trx, coverage.idOrdini);
  return (
    `Riserva scoperta per l'articolo ${article?.codice ?? pair.idArticolo} ` +
    `nella sede ${site?.nome ?? pair.idSede}: riservata ${qty(coverage.riservata)}, ` +
    `disponibile ${qty(coverage.disponibile)}, scoperta ${qty(scoperta)}. ` +
    `Ordini coinvolti: ${orders}.`
  );
}

async function describeOrders(trx: Transaction<DB>, idOrdini: readonly number[]): Promise<string> {
  if (idOrdini.length === 0) return 'nessun ordine cliente';
  const rows = await trx
    .selectFrom('ORDINE_CLIENTE')
    .select(['id_ordine', 'codice'])
    .where('id_ordine', 'in', idOrdini)
    .orderBy('id_ordine')
    .execute();
  return rows.map((row) => `${row.codice} (id ${row.id_ordine})`).join(', ');
}

function qty(n: number): string {
  return n.toLocaleString('it-IT', { maximumFractionDigits: MAX_FRACTION_DIGITS });
}
