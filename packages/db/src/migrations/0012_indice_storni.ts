import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

// The movements list shows which movement was reversed by which (LEFT JOIN on
// id_movimento_stornato). Without an index SQLite would build a transient one over the whole,
// ever-growing ledger on every page.
const DDL = `
CREATE INDEX ix_mov_stornato ON MOVIMENTO_STOCK(id_movimento_stornato);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
