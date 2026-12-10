import type { DB } from '@nbwms/db';
import type { Kysely } from 'kysely';
import { containsAny, type Page, type PageOptions, pageOf } from './paging.js';

// Read side of the CRM master data, for the interface. Every list is ordered by its id.

type Search = PageOptions & { cerca?: string | undefined };

export function listSites(db: Kysely<DB>, o: PageOptions): Promise<Page<Record<string, unknown>>> {
  let query = db.selectFrom('SEDE').selectAll();
  if (o.dopoId !== undefined) query = query.where('id_sede', '>', o.dopoId);
  return query
    .orderBy('id_sede')
    .limit(o.limite + 1)
    .execute()
    .then((rows) => pageOf(rows, o.limite, (r) => r.id_sede));
}

export async function listArticles(db: Kysely<DB>, o: Search) {
  let query = db.selectFrom('ARTICOLO').selectAll();
  if (o.cerca !== undefined) query = query.where(containsAny(['codice', 'descrizione'], o.cerca));
  if (o.dopoId !== undefined) query = query.where('id_articolo', '>', o.dopoId);
  const rows = await query
    .orderBy('id_articolo')
    .limit(o.limite + 1)
    .execute();
  return pageOf(rows, o.limite, (r) => r.id_articolo);
}

export async function listCustomers(db: Kysely<DB>, o: Search) {
  let query = db.selectFrom('CLIENTE').selectAll();
  if (o.cerca !== undefined) {
    query = query.where(containsAny(['ragione_sociale', 'nome', 'cognome', 'email'], o.cerca));
  }
  if (o.dopoId !== undefined) query = query.where('id_cliente', '>', o.dopoId);
  const rows = await query
    .orderBy('id_cliente')
    .limit(o.limite + 1)
    .execute();
  return pageOf(rows, o.limite, (r) => r.id_cliente);
}

export async function listSuppliers(db: Kysely<DB>, o: Search) {
  let query = db.selectFrom('FORNITORE').selectAll();
  if (o.cerca !== undefined) {
    query = query.where(containsAny(['ragione_sociale', 'referente', 'email'], o.cerca));
  }
  if (o.dopoId !== undefined) query = query.where('id_fornitore', '>', o.dopoId);
  const rows = await query
    .orderBy('id_fornitore')
    .limit(o.limite + 1)
    .execute();
  return pageOf(rows, o.limite, (r) => r.id_fornitore);
}

export async function listOrders(db: Kysely<DB>, o: Search & { stato?: string | undefined }) {
  let query = db
    .selectFrom('ORDINE_CLIENTE as o')
    .innerJoin('CLIENTE as c', 'c.id_cliente', 'o.id_cliente')
    .selectAll('o')
    .select('c.ragione_sociale as cliente');
  if (o.stato !== undefined) query = query.where('o.stato', '=', o.stato);
  if (o.cerca !== undefined) {
    query = query.where(containsAny(['o.codice', 'c.ragione_sociale'], o.cerca));
  }
  if (o.dopoId !== undefined) query = query.where('o.id_ordine', '>', o.dopoId);
  const rows = await query
    .orderBy('o.id_ordine')
    .limit(o.limite + 1)
    .execute();
  return pageOf(rows, o.limite, (r) => r.id_ordine);
}

/** One customer order with its lines (article codice and descrizione included), or null. */
export async function orderDetail(db: Kysely<DB>, idOrdine: number) {
  const header = await db
    .selectFrom('ORDINE_CLIENTE as o')
    .innerJoin('CLIENTE as c', 'c.id_cliente', 'o.id_cliente')
    .selectAll('o')
    .select('c.ragione_sociale as cliente')
    .where('o.id_ordine', '=', idOrdine)
    .executeTakeFirst();
  if (header === undefined) return null;
  const righe = await db
    .selectFrom('RIGA_ORDINE as r')
    .leftJoin('ARTICOLO as a', 'a.id_articolo', 'r.id_articolo')
    .select(['r.id_riga_ordine', 'r.id_articolo', 'r.tipo_riga', 'r.descrizione', 'r.quantita'])
    .select(['a.codice as codice_articolo', 'a.descrizione as descrizione_articolo'])
    .where('r.id_ordine', '=', idOrdine)
    .orderBy('r.id_riga_ordine')
    .execute();
  return { ...header, righe };
}
