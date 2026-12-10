import {
  listArticles,
  listCustomers,
  listOrders,
  listSites,
  listSuppliers,
  orderDetail,
} from '@nbwms/domain';
import { z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';
import { searchablePage, uiPage } from './paging.js';
import { idParams, ok } from './read.js';

// GET side of /api/v1/anagrafiche (the CRM writes with PUT, see master-data.ts).
// `ordini` are the customer orders. All need `wms:read`.

const READ_SCOPE = 'wms:read';
const ORDER_STATES = [
  'confermato',
  'in_approvvigionamento',
  'in_assemblaggio',
  'pronto',
  'spedito',
  'consegnato',
  'annullato',
] as const;

export const sitesQuery = z.strictObject({ ...uiPage });
export const searchableQuery = z.strictObject({ ...searchablePage });
export const ordersQuery = z.strictObject({
  ...searchablePage,
  stato: z.enum(ORDER_STATES).optional(),
});

type Db = RouteDeps['db'];
type Loader = (db: Db, query: unknown) => Promise<unknown>;

const lists: Record<string, { schema: z.ZodType; load: Loader }> = {
  sedi: { schema: sitesQuery, load: (db, q) => listSites(db, withPage(q)) },
  articoli: { schema: searchableQuery, load: (db, q) => listArticles(db, withPage(q)) },
  clienti: { schema: searchableQuery, load: (db, q) => listCustomers(db, withPage(q)) },
  fornitori: { schema: searchableQuery, load: (db, q) => listSuppliers(db, withPage(q)) },
  ordini: { schema: ordersQuery, load: (db, q) => listOrders(db, withPage(q)) },
};

/** Query fields renamed for the domain layer (`dopo` → `dopoId`). */
function withPage(q: unknown) {
  const { dopo, ...rest } = q as { dopo?: number; limite: number; cerca?: string; stato?: string };
  return { ...rest, dopoId: dopo };
}

export const MASTER_DATA_READ_TYPES = Object.keys(lists);

export function registerMasterDataReadRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  app.get<{ Params: { tipo: string } }>('/api/v1/anagrafiche/:tipo', async (request) => {
    actorOf(request, READ_SCOPE);
    const list = lists[request.params.tipo];
    if (list === undefined || !Object.hasOwn(lists, request.params.tipo)) {
      throw notFound(`Tipo di anagrafica sconosciuto: ${request.params.tipo}.`);
    }
    return ok(await list.load(db, parseOrThrow(list.schema, request.query)));
  });
  app.get('/api/v1/anagrafiche/ordini/:id', async (request) => {
    actorOf(request, READ_SCOPE);
    const { id } = parseOrThrow(idParams, request.params);
    const detail = await orderDetail(db, id);
    if (detail === null) throw notFound('Ordine non trovato.');
    return ok(detail);
  });
}
