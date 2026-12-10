import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import { QTY_TOLERANCE, roundQty } from '@nbwms/shared';
import { type Kysely, sql, type Transaction } from 'kysely';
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
  // Read-only pass in a DEFERRED transaction (a consistent WAL snapshot): it never takes the
  // write lock, so other processes can write meanwhile. Only divergences need a write.
  const { expected, actual } = await readSnapshot(db);
  {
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
    if (divergent.length > 0) {
      await db.transaction().execute((trx) => openAnomalies(trx, divergent));
    }
    return { checked: keys.size, divergent };
  }
}

type Reader = Kysely<DB>;

async function readSnapshot(db: Kysely<DB>): Promise<{ expected: Entry[]; actual: Entry[] }> {
  return db.connection().execute(async (connection) => {
    await sql`BEGIN DEFERRED`.execute(connection);
    try {
      const expected = await expectedBalances(connection);
      const actual = await actualBalances(connection);
      return { expected, actual };
    } finally {
      await sql`COMMIT`.execute(connection);
    }
  });
}

type Entry = { key: Key; quantita: number };

/**
 * Σ movements into (location, state) minus Σ movements out of it, aggregated by the database
 * (UNION ALL of the "+" and "−" sides) so the ledger is never loaded into memory.
 */
async function expectedBalances(trx: Reader): Promise<Entry[]> {
  const { rows } = await sql<{
    id_articolo: number;
    id_ubicazione: number;
    stato: string;
    quantita: number;
  }>`
    SELECT id_articolo, id_ubicazione, stato, SUM(delta) AS quantita
    FROM (
      SELECT id_articolo, id_ubicazione_a AS id_ubicazione, stato_a AS stato, quantita AS delta
        FROM MOVIMENTO_STOCK
       WHERE id_ubicazione_a IS NOT NULL AND stato_a IS NOT NULL
      UNION ALL
      SELECT id_articolo, id_ubicazione_da AS id_ubicazione, stato_da AS stato, -quantita AS delta
        FROM MOVIMENTO_STOCK
       WHERE id_ubicazione_da IS NOT NULL AND stato_da IS NOT NULL
    )
    GROUP BY id_articolo, id_ubicazione, stato`.execute(trx);
  return rows.map((r) => ({
    key: { idArticolo: r.id_articolo, idUbicazione: r.id_ubicazione, stato: r.stato },
    quantita: r.quantita,
  }));
}

async function actualBalances(trx: Reader): Promise<Entry[]> {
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
