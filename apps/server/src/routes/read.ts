import { STOCK_STATES, z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';

// Read API (design §Obiettivi 5): balances, availability, movements, locations, reservations.
// All need scope `wms:read`; lists are ordered by id so that pagination is deterministic.

export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;
const READ_SCOPE = 'wms:read';
export const RESERVATION_STATES = ['attiva', 'rilasciata', 'consumata'] as const;

const id = z.coerce.number().int().positive();
const page = {
  limite: z.coerce.number().int().min(1).max(MAX_PAGE_SIZE).default(DEFAULT_PAGE_SIZE),
  dopo_id: z.coerce.number().int().nonnegative().optional(),
};

export const stockQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  id_ubicazione: id.optional(),
  stato: z.enum(STOCK_STATES).optional(),
});
export const availabilityQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
});
export const movementsQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  id_ubicazione: id.optional(),
  id_unita_prodotto: id.optional(),
  tipo: z.string().trim().min(1).optional(),
  ...page,
});
export const locationsQuery = z.strictObject({
  id_sede: id.optional(),
  tipo: z.string().trim().min(1).optional(),
  attiva: z.enum(['0', '1']).optional(),
  ...page,
});
export const reservationsQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  id_ordine_cliente: id.optional(),
  stato: z.enum(RESERVATION_STATES).optional(),
  ...page,
});
export const idParams = z.strictObject({ id });

const ok = <T>(dati: T) => ({ ok: true as const, dati });

type Db = RouteDeps['db'];

async function listStock(db: Db, q: z.infer<typeof stockQuery>) {
  let query = db
    .selectFrom('SALDO_STOCK as s')
    .innerJoin('UBICAZIONE as u', 'u.id_ubicazione', 's.id_ubicazione')
    .select(['s.id_articolo', 's.id_ubicazione', 'u.id_sede', 'u.codice as codice_ubicazione'])
    .select(['s.stato_stock', 's.quantita', 's.aggiornato_il'])
    .where('s.quantita', '!=', 0);
  if (q.id_articolo !== undefined) query = query.where('s.id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('u.id_sede', '=', q.id_sede);
  if (q.id_ubicazione !== undefined) query = query.where('s.id_ubicazione', '=', q.id_ubicazione);
  if (q.stato !== undefined) query = query.where('s.stato_stock', '=', q.stato);
  return query
    .orderBy('s.id_articolo')
    .orderBy('s.id_ubicazione')
    .orderBy('s.stato_stock')
    .execute();
}

async function listAvailability(db: Db, q: z.infer<typeof availabilityQuery>) {
  let query = db.selectFrom('V_DISPONIBILITA').selectAll();
  if (q.id_articolo !== undefined) query = query.where('id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('id_sede', '=', q.id_sede);
  return query.orderBy('id_sede').orderBy('id_articolo').execute();
}

async function listMovements(db: Db, q: z.infer<typeof movementsQuery>) {
  let query = db.selectFrom('MOVIMENTO_STOCK').selectAll();
  if (q.id_articolo !== undefined) query = query.where('id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('id_sede', '=', q.id_sede);
  if (q.id_unita_prodotto !== undefined) {
    query = query.where('id_unita_prodotto', '=', q.id_unita_prodotto);
  }
  if (q.tipo !== undefined) query = query.where('tipo', '=', q.tipo);
  const location = q.id_ubicazione;
  if (location !== undefined) {
    query = query.where((eb) =>
      eb.or([eb('id_ubicazione_da', '=', location), eb('id_ubicazione_a', '=', location)]),
    );
  }
  if (q.dopo_id !== undefined) query = query.where('id_movimento', '>', q.dopo_id);
  return query.orderBy('id_movimento').limit(q.limite).execute();
}

async function listLocations(db: Db, q: z.infer<typeof locationsQuery>) {
  let query = db.selectFrom('UBICAZIONE').selectAll();
  if (q.id_sede !== undefined) query = query.where('id_sede', '=', q.id_sede);
  if (q.tipo !== undefined) query = query.where('tipo', '=', q.tipo);
  if (q.attiva !== undefined) query = query.where('attiva', '=', Number(q.attiva));
  if (q.dopo_id !== undefined) query = query.where('id_ubicazione', '>', q.dopo_id);
  return query.orderBy('id_ubicazione').limit(q.limite).execute();
}

/** One location with its non-zero balances ("scheda ubicazione"). */
async function locationSheet(db: Db, idUbicazione: number) {
  const location = await db
    .selectFrom('UBICAZIONE')
    .selectAll()
    .where('id_ubicazione', '=', idUbicazione)
    .executeTakeFirst();
  if (location === undefined) throw notFound('Ubicazione non trovata.');
  const saldi = await db
    .selectFrom('SALDO_STOCK')
    .select(['id_articolo', 'stato_stock', 'quantita', 'aggiornato_il'])
    .where('id_ubicazione', '=', idUbicazione)
    .where('quantita', '!=', 0)
    .orderBy('id_articolo')
    .orderBy('stato_stock')
    .execute();
  return { ...location, saldi };
}

async function listReservations(db: Db, q: z.infer<typeof reservationsQuery>) {
  let query = db.selectFrom('RISERVA').selectAll();
  if (q.id_articolo !== undefined) query = query.where('id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('id_sede', '=', q.id_sede);
  if (q.id_ordine_cliente !== undefined) {
    query = query.where('id_ordine_cliente', '=', q.id_ordine_cliente);
  }
  if (q.stato !== undefined) query = query.where('stato', '=', q.stato);
  if (q.dopo_id !== undefined) query = query.where('id_riserva', '>', q.dopo_id);
  return query.orderBy('id_riserva').limit(q.limite).execute();
}

/** A GET route that needs `wms:read`, validates its query and wraps the result. */
function readRoute<Q>(
  app: FastifyInstance,
  url: string,
  schema: z.ZodType<Q>,
  load: (query: Q) => Promise<unknown>,
): void {
  app.get(url, async (request) => {
    actorOf(request, READ_SCOPE);
    return ok(await load(parseOrThrow(schema, request.query)));
  });
}

export function registerReadRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  readRoute(app, '/api/v1/giacenze', stockQuery, (q) => listStock(db, q));
  readRoute(app, '/api/v1/disponibilita', availabilityQuery, (q) => listAvailability(db, q));
  readRoute(app, '/api/v1/movimenti', movementsQuery, (q) => listMovements(db, q));
  readRoute(app, '/api/v1/ubicazioni', locationsQuery, (q) => listLocations(db, q));
  readRoute(app, '/api/v1/riserve', reservationsQuery, (q) => listReservations(db, q));
  app.get('/api/v1/ubicazioni/:id', async (request) => {
    actorOf(request, READ_SCOPE);
    const { id: idUbicazione } = parseOrThrow(idParams, request.params);
    return ok(await locationSheet(db, idUbicazione));
  });
}
