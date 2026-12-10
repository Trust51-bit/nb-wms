import { DbError } from '@nbwms/db';
import { DomainError, QTY_TOLERANCE, roundQty } from '@nbwms/shared';
import { findRow, type LooseDb, type Row } from './persist.js';

// Order lines are replaced in bulk: lines are upserted by CRM id, lines absent from the new
// list are deleted. Customer order lines covered by an active reservation are protected.

export type LineSpec = {
  table: string;
  idColumn: string;
  parentColumn: string;
};

export type LineInput = Row & { id: number; quantita: number; id_articolo?: number | null };

export async function linesOf(db: LooseDb, spec: LineSpec, idOrdine: number): Promise<Row[]> {
  return db
    .selectFrom(spec.table)
    .selectAll()
    .where(spec.parentColumn, '=', idOrdine)
    .orderBy(spec.idColumn)
    .execute();
}

/** Writes the new lines of the order; returns them as stored. */
export async function replaceLines(
  db: LooseDb,
  spec: LineSpec,
  idOrdine: number,
  righe: readonly LineInput[],
): Promise<Row[]> {
  const existing = await linesOf(db, spec, idOrdine);
  const keep = new Set(righe.map((riga) => riga.id));
  const removed = existing.filter((row) => !keep.has(Number(row[spec.idColumn])));
  await deleteLines(db, spec, removed);
  for (const { id, ...values } of righe) {
    await upsertLine(db, spec, idOrdine, id, values);
  }
  return linesOf(db, spec, idOrdine);
}

async function upsertLine(
  db: LooseDb,
  spec: LineSpec,
  idOrdine: number,
  id: number,
  values: Row,
): Promise<void> {
  const current = await findRow(db, spec.table, spec.idColumn, id);
  if (current === undefined) {
    await db
      .insertInto(spec.table)
      .values({ ...values, [spec.idColumn]: id, [spec.parentColumn]: idOrdine })
      .execute();
    return;
  }
  if (current[spec.parentColumn] !== idOrdine) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'La riga appartiene a un altro ordine.', {
      fields: { righe: `La riga ${id} appartiene a un altro ordine` },
    });
  }
  await db.updateTable(spec.table).set(values).where(spec.idColumn, '=', id).execute();
}

async function deleteLines(db: LooseDb, spec: LineSpec, removed: readonly Row[]): Promise<void> {
  for (const row of removed) {
    try {
      await db
        .deleteFrom(spec.table)
        .where(spec.idColumn, '=', row[spec.idColumn] as number)
        .execute();
    } catch (error) {
      if (!(error instanceof DbError) || error.code !== 'SQLITE_CONSTRAINT_FOREIGNKEY') throw error;
      throw rowsInUse([Number(row[spec.idColumn])], error);
    }
  }
}

/**
 * Per article with an active reservation on the order, the new lines must still cover the
 * reserved quantity; otherwise the lines of that article are in use.
 */
export async function checkReservedLines(
  db: LooseDb,
  spec: LineSpec,
  idOrdine: number,
  righe: readonly LineInput[],
): Promise<void> {
  const reserved = await db
    .selectFrom('RISERVA')
    .select(['id_articolo', 'quantita'])
    .where('id_ordine_cliente', '=', idOrdine)
    .where('stato', '=', 'attiva')
    .execute();
  const reservedByArticle = new Map<number, number>();
  for (const row of reserved) {
    const article = Number(row.id_articolo);
    reservedByArticle.set(article, (reservedByArticle.get(article) ?? 0) + Number(row.quantita));
  }
  const existing = await linesOf(db, spec, idOrdine);
  const inUse: number[] = [];
  for (const [article, quantity] of reservedByArticle) {
    const next = righe
      .filter((riga) => riga.id_articolo === article)
      .reduce((sum, riga) => sum + riga.quantita, 0);
    if (roundQty(next) + QTY_TOLERANCE >= roundQty(quantity)) continue;
    const lines = existing.filter((row) => row.id_articolo === article);
    inUse.push(...lines.map((row) => Number(row[spec.idColumn])));
  }
  if (inUse.length > 0) throw rowsInUse(inUse);
}

function rowsInUse(ids: readonly number[], cause?: unknown): DomainError {
  return new DomainError(
    'RIGHE_IN_USO',
    'Alcune righe non possono essere rimosse o ridotte: sono usate da riserve o da altri documenti.',
    { details: { righe: ids }, ...(cause === undefined ? {} : { cause }) },
  );
}
