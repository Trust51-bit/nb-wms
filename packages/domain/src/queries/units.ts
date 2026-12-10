import type { DB } from '@nbwms/db';
import type { Kysely } from 'kysely';
import { type Page, type PageOptions, pageOf } from './paging.js';

// Serial units present in the warehouse, so a screen can pick the unit a movement acts on.

export type UnitFilters = PageOptions & {
  idArticolo: number;
  idUbicazione?: number | undefined;
  stato?: string | undefined;
};

export async function listUnits(db: Kysely<DB>, f: UnitFilters): Promise<Page<UnitRow>> {
  let query = db
    .selectFrom('UNITA_PRODOTTO')
    .select(['id_unita_prodotto', 'id_articolo', 'barcode_interno', 'seriale_produttore'])
    .select(['stato_stock', 'id_sede', 'id_ubicazione'])
    .where('id_articolo', '=', f.idArticolo)
    .where('presenza', '=', 'presente');
  if (f.idUbicazione !== undefined) query = query.where('id_ubicazione', '=', f.idUbicazione);
  if (f.stato !== undefined) query = query.where('stato_stock', '=', f.stato);
  if (f.dopoId !== undefined) query = query.where('id_unita_prodotto', '>', f.dopoId);
  const rows = await query
    .orderBy('id_unita_prodotto')
    .limit(f.limite + 1)
    .execute();
  return pageOf(rows, f.limite, (r) => r.id_unita_prodotto);
}

export type UnitRow = {
  id_unita_prodotto: number;
  id_articolo: number;
  barcode_interno: string;
  seriale_produttore: string | null;
  stato_stock: string | null;
  id_sede: number | null;
  id_ubicazione: number | null;
};
