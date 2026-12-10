import type { DB } from '@nbwms/db';
import type { Kysely } from 'kysely';
import { type Page, type PageOptions, pageOf } from './paging.js';

/** `aperta` covers every state that still needs attention; `chiusa` is everything else. */
const OPEN_STATES = ['aperta', 'in_verifica'] as const;

export type AnomalyFilters = PageOptions & {
  stato?: 'aperta' | 'chiusa' | undefined;
  tipo?: string | undefined;
};

export async function listAnomalies(
  db: Kysely<DB>,
  filters: AnomalyFilters,
): Promise<Page<Awaited<ReturnType<typeof rows>>[number]>> {
  const found = await rows(db, filters);
  return pageOf(found, filters.limite, (row) => row.id_anomalia);
}

function rows(db: Kysely<DB>, f: AnomalyFilters) {
  let query = db
    .selectFrom('ANOMALIA as an')
    .leftJoin('TIPO_ANOMALIA as t', 't.codice', 'an.tipo')
    .leftJoin('SEDE as sd', 'sd.id_sede', 'an.id_sede')
    .selectAll('an')
    .select(['t.descrizione as tipo_descrizione', 'sd.nome as sede_nome']);
  if (f.stato === 'aperta') query = query.where('an.stato', 'in', OPEN_STATES);
  if (f.stato === 'chiusa') query = query.where('an.stato', 'not in', OPEN_STATES);
  if (f.tipo !== undefined) query = query.where('an.tipo', '=', f.tipo);
  if (f.dopoId !== undefined) query = query.where('an.id_anomalia', '>', f.dopoId);
  return query
    .orderBy('an.id_anomalia')
    .limit(f.limite + 1)
    .execute();
}
