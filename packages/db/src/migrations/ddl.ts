import { type Kysely, sql } from 'kysely';

/** Default for every timestamp column: ISO 8601 UTC with milliseconds. */
export const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

/** Executes a block of DDL statements separated by `;` (no `;` inside literals). */
// biome-ignore lint/suspicious/noExplicitAny: DDL runs on an untyped database
export async function runDdl(db: Kysely<any>, ddl: string): Promise<void> {
  const statements = ddl
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
  for (const statement of statements) {
    await sql.raw(statement).execute(db);
  }
}
