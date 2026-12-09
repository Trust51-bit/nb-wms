import { type Kysely, sql } from 'kysely';

const STATEMENT_EXCERPT_LENGTH = 160;

/** Default for every timestamp column: ISO 8601 UTC with milliseconds. */
export const NOW = "(strftime('%Y-%m-%dT%H:%M:%fZ','now'))";

/**
 * Executes a block of DDL statements separated by `;`. Line comments are removed first
 * (no string literal in the schema contains `--` or `;`).
 */
// biome-ignore lint/suspicious/noExplicitAny: DDL runs on an untyped database
export async function runDdl(db: Kysely<any>, ddl: string): Promise<void> {
  const statements = ddl
    .replace(/--[^\n]*/g, '')
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter((statement) => statement.length > 0);
  for (const statement of statements) {
    try {
      await sql.raw(statement).execute(db);
    } catch (error) {
      const excerpt = statement.replace(/\s+/g, ' ').slice(0, STATEMENT_EXCERPT_LENGTH);
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${reason} — in: ${excerpt}`, { cause: error });
    }
  }
}
