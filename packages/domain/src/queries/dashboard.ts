import type { DB } from '@nbwms/db';
import { type Kysely, sql } from 'kysely';

// Numbers for the home screen, read straight from the balances so they always agree with
// the giacenze list (the open-anomaly states mirror queries/anomalies.ts).

const RECENT_MOVEMENTS = 10;
/** The home screen shows only the worst uncovered pairs; the total tells how many exist. */
const UNCOVERED_LIMIT = 20;
const OPEN_ANOMALY_STATES = ['aperta', 'in_verifica'] as const;

export async function dashboardOf(db: Kysely<DB>) {
  const stock = await db
    .selectFrom('SALDO_STOCK')
    .select([
      sql<number>`COUNT(DISTINCT id_articolo)`.as('articoli'),
      sql<number>`COALESCE(SUM(CASE WHEN stato_stock = 'disponibile' THEN quantita END), 0)`.as(
        'disponibili',
      ),
      sql<number>`COALESCE(SUM(CASE WHEN stato_stock = 'bloccato' THEN quantita END), 0)`.as(
        'bloccati',
      ),
      sql<number>`COALESCE(SUM(CASE WHEN stato_stock = 'controllo' THEN quantita END), 0)`.as(
        'in_controllo',
      ),
    ])
    .where('quantita', '!=', 0)
    .executeTakeFirstOrThrow();
  const reserved = await db
    .selectFrom('RISERVA')
    .select(sql<number>`COALESCE(SUM(quantita), 0)`.as('riservati'))
    .where('stato', '=', 'attiva')
    .executeTakeFirstOrThrow();
  const anomalies = await db
    .selectFrom('ANOMALIA')
    .select(sql<number>`COUNT(*)`.as('aperte'))
    .where('stato', 'in', OPEN_ANOMALY_STATES)
    .executeTakeFirstOrThrow();
  const outbox = await outboxCounts(db);
  const ultimi_movimenti = await db
    .selectFrom('MOVIMENTO_STOCK as m')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 'm.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'm.id_sede')
    .leftJoin('UBICAZIONE as ud', 'ud.id_ubicazione', 'm.id_ubicazione_da')
    .leftJoin('UBICAZIONE as ua', 'ua.id_ubicazione', 'm.id_ubicazione_a')
    .selectAll('m')
    .select(['a.codice as articolo_codice', 'a.descrizione as articolo_descrizione'])
    .select(['ud.codice as ubicazione_da_codice', 'ua.codice as ubicazione_a_codice'])
    .select('sd.nome as sede_nome')
    .orderBy('m.id_movimento', 'desc')
    .limit(RECENT_MOVEMENTS)
    .execute();
  const riserve_scoperte = await db
    .selectFrom('V_DISPONIBILITA as v')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 'v.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'v.id_sede')
    .select(['a.id_articolo', 'a.codice', 'a.descrizione', 'v.id_sede', 'v.libera'])
    .select('sd.nome as sede_nome')
    .where('v.libera', '<', 0)
    .orderBy('v.libera')
    .orderBy('a.id_articolo')
    .orderBy('v.id_sede')
    .limit(UNCOVERED_LIMIT)
    .execute();
  const uncovered = await db
    .selectFrom('V_DISPONIBILITA')
    .select(sql<number>`COUNT(*)`.as('totale'))
    .where('libera', '<', 0)
    .executeTakeFirstOrThrow();
  return {
    articoli_a_stock: stock.articoli,
    pezzi_disponibili: stock.disponibili,
    pezzi_riservati: reserved.riservati,
    pezzi_bloccati: stock.bloccati,
    pezzi_in_controllo: stock.in_controllo,
    anomalie_aperte: anomalies.aperte,
    avvisi_crm_in_coda: outbox.in_coda,
    avvisi_crm_in_errore: outbox.in_errore,
    ultimi_movimenti,
    riserve_scoperte,
    riserve_scoperte_totale: uncovered.totale,
  };
}

/** CRM notices waiting to be sent (`da_inviare`) and given up on (`errore`). */
export async function outboxCounts(db: Kysely<DB>) {
  const row = await db
    .selectFrom('OUTBOX_EVENTO')
    .select([
      sql<number>`COALESCE(SUM(stato = 'da_inviare'), 0)`.as('in_coda'),
      sql<number>`COALESCE(SUM(stato = 'errore'), 0)`.as('in_errore'),
    ])
    .executeTakeFirstOrThrow();
  return { in_coda: row.in_coda, in_errore: row.in_errore };
}
