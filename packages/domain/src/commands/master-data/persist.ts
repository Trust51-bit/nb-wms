import { DbError } from '@nbwms/db';
import { DomainError, InvalidCodeError, normalizeCode } from '@nbwms/shared';
import type { Kysely } from 'kysely';

// Table-agnostic persistence helpers for UpsertMasterData. The table and column names come
// from the fixed per-type specs in master-data.ts, never from caller input.

/** Loosely typed handle: the generic helpers address tables by name. */
export type LooseDb = Kysely<Record<string, Record<string, unknown>>>;
export type Row = Record<string, unknown>;

/** A foreign key to check before writing: `field` is the key shown to the caller. */
export type Ref = {
  field: string;
  table: string;
  idColumn: string;
  id: number | null | undefined;
  message: string;
};

export type Upserted = { creato: boolean; prima: Row | null; dopo: Row };

export async function findRow(
  db: LooseDb,
  table: string,
  idColumn: string,
  id: number,
): Promise<Row | undefined> {
  return db.selectFrom(table).selectAll().where(idColumn, '=', id).executeTakeFirst();
}

/** Inserts the row with the CRM id, or updates only the given columns when it exists. */
export async function upsertRow(
  db: LooseDb,
  table: string,
  idColumn: string,
  id: number,
  values: Row,
): Promise<Upserted> {
  const prima = (await findRow(db, table, idColumn, id)) ?? null;
  if (prima === null) {
    await db
      .insertInto(table)
      .values({ ...values, [idColumn]: id })
      .execute();
  } else if (Object.values(values).some((value) => value !== undefined)) {
    await db.updateTable(table).set(values).where(idColumn, '=', id).execute();
  }
  const dopo = await findRow(db, table, idColumn, id);
  if (dopo === undefined) throw new Error(`Row ${table}#${id} missing after upsert`);
  return { creato: prima === null, prima, dopo };
}

/** Throws RIFERIMENTO_MANCANTE listing every referenced record the WMS does not know yet. */
export async function checkRefs(db: LooseDb, refs: readonly Ref[]): Promise<void> {
  const missing: Record<string, string> = {};
  for (const ref of refs) {
    if (ref.id === null || ref.id === undefined) continue;
    const found = await findRow(db, ref.table, ref.idColumn, ref.id);
    if (found === undefined) missing[ref.field] = ref.message;
  }
  if (Object.keys(missing).length === 0) return;
  throw new DomainError(
    'RIFERIMENTO_MANCANTE',
    'Un record collegato non è ancora stato inviato al WMS: invialo prima di questo.',
    { fields: missing },
  );
}

/** C-27: trims and uppercases the listed code columns (null and absent values are kept). */
export function normalizeCodes(values: Row, columns: readonly string[]): Row {
  const normalized = columns.flatMap((column): Array<[string, string]> => {
    const value = values[column];
    return typeof value === 'string' ? [[column, codeOf(column, value)]] : [];
  });
  return { ...values, ...Object.fromEntries(normalized) };
}

function codeOf(column: string, value: string): string {
  try {
    return normalizeCode(value);
  } catch (error) {
    if (!(error instanceof InvalidCodeError)) throw error;
    throw new DomainError('ERRORE_VALIDAZIONE', 'Dati non validi: controlla i campi indicati.', {
      fields: { [column]: error.message },
    });
  }
}

const UNIQUE_FAILED = /UNIQUE constraint failed: (?:\w+\.)?(\w+)/;

/** Maps residual constraint errors of the database to domain errors. */
export function mapConstraintError(error: unknown): unknown {
  if (!(error instanceof DbError)) return error;
  if (error.code === 'SQLITE_CONSTRAINT_FOREIGNKEY') {
    return new DomainError(
      'RIFERIMENTO_MANCANTE',
      'Un record collegato non è ancora stato inviato al WMS: invialo prima di questo.',
      { cause: error },
    );
  }
  if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') {
    const column = UNIQUE_FAILED.exec(error.message)?.[1] ?? 'input';
    return new DomainError('ERRORE_VALIDAZIONE', 'Valore già in uso da un altro record.', {
      fields: { [column]: 'Valore già in uso da un altro record' },
      cause: error,
    });
  }
  return error;
}

/** Splits `dati` into the table's own columns and the named nested parts. */
export function splitDati<D extends Row, K extends keyof D>(
  dati: D,
  nested: readonly K[],
): { own: Row; rest: Pick<D, K> } {
  const own: Row = { ...dati };
  const rest: Partial<Pick<D, K>> = {};
  for (const key of nested) {
    rest[key] = dati[key];
    delete own[key as string];
  }
  return { own, rest: rest as Pick<D, K> };
}
