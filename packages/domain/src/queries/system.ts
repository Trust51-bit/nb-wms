import type { DB } from '@nbwms/db';
import type { Kysely } from 'kysely';
import { outboxCounts } from './dashboard.js';

/** Outbox health for the system screen: counts plus the most recent delivery error. */
export async function outboxStatus(db: Kysely<DB>) {
  const counts = await outboxCounts(db);
  const last = await db
    .selectFrom('OUTBOX_EVENTO')
    .select('ultimo_errore')
    .where('ultimo_errore', 'is not', null)
    .orderBy('id_evento', 'desc')
    .executeTakeFirst();
  return { ...counts, ultimo_errore: last?.ultimo_errore ?? null };
}
