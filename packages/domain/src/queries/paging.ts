import { sql } from 'kysely';

// Keyset paging for the interface reads: lists are ordered by their integer id and the
// cursor is the opaque (base64url) id of the last row delivered.

export type Page<T> = { elementi: T[]; prossimo: string | null };

const CURSOR_PREFIX = 'i:';
const CURSOR_BODY = /^i:([1-9]\d{0,15}|0)$/;

export function encodeCursor(id: number): string {
  return Buffer.from(`${CURSOR_PREFIX}${id}`).toString('base64url');
}

/** The id inside a cursor, or null when the text is not a cursor produced by `encodeCursor`. */
export function decodeCursor(cursor: string): number | null {
  if (!/^[A-Za-z0-9_-]{1,40}$/.test(cursor)) return null;
  const match = CURSOR_BODY.exec(Buffer.from(cursor, 'base64url').toString());
  const id = match?.[1] === undefined ? Number.NaN : Number(match[1]);
  return Number.isSafeInteger(id) ? id : null;
}

/** Trims the look-ahead row (queries fetch `limite + 1`) and derives the next cursor. */
export function pageOf<T>(rows: readonly T[], limite: number, idOf: (row: T) => number): Page<T> {
  const elementi = rows.slice(0, limite);
  const last = elementi[elementi.length - 1];
  const more = rows.length > limite && last !== undefined;
  return { elementi, prossimo: more ? encodeCursor(idOf(last)) : null };
}

/** Options shared by every paged list. */
export type PageOptions = { limite: number; dopoId?: number | undefined };

/** `%` and `_` typed by the user must match themselves. */
const LIKE_ESCAPE = '\\';

/**
 * SQL condition: any of `columns` contains `cerca` (NFC-normalised). SQLite LIKE ignores the
 * case of ASCII letters only; accented capitals are compared as stored.
 */
export function containsAny(columns: readonly string[], cerca: string) {
  const text = cerca.normalize('NFC').trim();
  const pattern = `%${text.replace(/[\\%_]/g, (c) => `${LIKE_ESCAPE}${c}`)}%`;
  return sql<boolean>`(${sql.join(
    columns.map((c) => sql`${sql.ref(c)} LIKE ${pattern} ESCAPE '\\'`),
    sql` OR `,
  )})`;
}
