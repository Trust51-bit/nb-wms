import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import { QTY_TOLERANCE, roundQty } from '@nbwms/shared';
import type { Kysely, Transaction } from 'kysely';
import { openAnomaly } from '../anomalies.js';

// Nightly check (S22): the balance of every (article, location, state) must equal the sum
// of the ledger movements. Divergences are reported as SALDO_DIVERGENTE anomalies for a
// human to resolve; balances are never corrected here.

const ANOMALY_TYPE = 'SALDO_DIVERGENTE';
const ANOMALY_CONTEXT = 'stock';

export type BalanceDivergence = {
  idArticolo: number;
  idUbicazione: number;
  stato: string;
  saldo: number;
  atteso: number;
};

export type ReconcileReport = { checked: number; divergent: BalanceDivergence[] };

type Key = { idArticolo: number; idUbicazione: number; stato: string };

const keyOf = (k: Key): string => `${k.idArticolo}|${k.idUbicazione}|${k.stato}`;

/** Recomputes balances from the ledger and opens one anomaly per divergence. */
export async function reconcileBalances(
  db: Kysely<DB>,
  _now: Date = new Date(),
): Promise<ReconcileReport> {
  return db.transaction().execute(async (trx) => {
    const expected = await expectedBalances(trx);
    const actual = await actualBalances(trx);
    const keys = new Map<string, Key>();
    for (const entry of [...expected, ...actual]) keys.set(keyOf(entry.key), entry.key);
    const expectedBy = new Map(expected.map((e) => [keyOf(e.key), e.quantita]));
    const actualBy = new Map(actual.map((a) => [keyOf(a.key), a.quantita]));
    const divergent: BalanceDivergence[] = [];
    for (const [id, key] of keys) {
      const saldo = roundQty(actualBy.get(id) ?? 0);
      const atteso = roundQty(expectedBy.get(id) ?? 0);
      if (Math.abs(saldo - atteso) <= QTY_TOLERANCE) continue;
      divergent.push({ ...key, saldo, atteso });
    }
    await openAnomalies(trx, divergent);
    return { checked: keys.size, divergent };
  });
}

type Entry = { key: Key; quantita: number };

/** Σ movements into (location, state) minus Σ movements out of it. */
async function expectedBalances(trx: Transaction<DB>): Promise<Entry[]> {
  const movements = await trx
    .selectFrom('MOVIMENTO_STOCK')
    .select([
      'id_articolo',
      'quantita',
      'id_ubicazione_da',
      'stato_da',
      'id_ubicazione_a',
      'stato_a',
    ])
    .execute();
  const totals = new Map<string, Entry>();
  const add = (key: Key, delta: number) => {
    const id = keyOf(key);
    const current = totals.get(id);
    totals.set(id, { key, quantita: (current?.quantita ?? 0) + delta });
  };
  for (const m of movements) {
    if (m.id_ubicazione_a !== null && m.stato_a !== null) {
      add(
        { idArticolo: m.id_articolo, idUbicazione: m.id_ubicazione_a, stato: m.stato_a },
        m.quantita,
      );
    }
    if (m.id_ubicazione_da !== null && m.stato_da !== null) {
      add(
        { idArticolo: m.id_articolo, idUbicazione: m.id_ubicazione_da, stato: m.stato_da },
        -m.quantita,
      );
    }
  }
  return [...totals.values()];
}

async function actualBalances(trx: Transaction<DB>): Promise<Entry[]> {
  const rows = await trx
    .selectFrom('SALDO_STOCK')
    .select(['id_articolo', 'id_ubicazione', 'stato_stock', 'quantita'])
    .execute();
  return rows.map((r) => ({
    key: { idArticolo: r.id_articolo, idUbicazione: r.id_ubicazione, stato: r.stato_stock },
    quantita: r.quantita,
  }));
}

async function openAnomalies(
  trx: Transaction<DB>,
  divergent: readonly BalanceDivergence[],
): Promise<void> {
  if (divergent.length === 0) return;
  const system = await trx
    .selectFrom('UTENTE')
    .select('id_utente')
    .where('email', '=', SYSTEM_USER_EMAIL)
    .executeTakeFirstOrThrow();
  for (const d of divergent) {
    const article = await trx
      .selectFrom('ARTICOLO')
      .select('codice')
      .where('id_articolo', '=', d.idArticolo)
      .executeTakeFirst();
    const location = await trx
      .selectFrom('UBICAZIONE')
      .select(['codice', 'id_sede'])
      .where('id_ubicazione', '=', d.idUbicazione)
      .executeTakeFirstOrThrow();
    await openAnomaly(trx, {
      tipo: ANOMALY_TYPE,
      contesto: ANOMALY_CONTEXT,
      idSede: location.id_sede,
      idUtente: system.id_utente,
      descrizione:
        `Saldo divergente dal registro: articolo ${article?.codice ?? d.idArticolo}, ` +
        `ubicazione ${location.codice}, stato ${d.stato}: saldo ${d.saldo}, atteso ${d.atteso}.`,
    });
  }
}
