import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

/** Message raised by the database when someone tries to change or delete a movement (R-20). */
export const LEDGER_IMMUTABLE_MESSAGE =
  'R-20: i movimenti non si modificano né si cancellano; usa un movimento di storno';

// R-20 enforced by the database too, not only by the domain: the ledger is append-only.
// Trigger bodies stay on one line because runDdl splits statements on ";" + newline.
const DDL = `
CREATE TRIGGER trg_movimento_no_update BEFORE UPDATE ON MOVIMENTO_STOCK
BEGIN SELECT RAISE(ABORT, '${LEDGER_IMMUTABLE_MESSAGE}'); END;

CREATE TRIGGER trg_movimento_no_delete BEFORE DELETE ON MOVIMENTO_STOCK
BEGIN SELECT RAISE(ABORT, '${LEDGER_IMMUTABLE_MESSAGE}'); END;

-- Searches and exports by period (movements of a day, of a month) without a full scan.
CREATE INDEX ix_mov_registrato ON MOVIMENTO_STOCK(registrato_il);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
