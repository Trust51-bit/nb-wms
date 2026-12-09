import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

// M1 final review: the webhook give-up window (24 h) counts from the first failed delivery
// attempt, not from the event creation, so events queued while no URL was configured still get
// real retries once the CRM is reachable.
const DDL = `
ALTER TABLE OUTBOX_EVENTO ADD COLUMN primo_fallimento_il TEXT NULL;
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
