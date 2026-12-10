import type { Kysely } from 'kysely';
import { runDdl } from './ddl.js';

// The locations list counts the articles held in each location. The balance primary key starts
// with the article, so without this index every row of the list would scan the whole table.
const DDL = `
CREATE INDEX ix_saldo_ubicazione ON SALDO_STOCK(id_ubicazione);
`;

// biome-ignore lint/suspicious/noExplicitAny: migrations run on an untyped database
export async function up(db: Kysely<any>): Promise<void> {
  await runDdl(db, DDL);
}
