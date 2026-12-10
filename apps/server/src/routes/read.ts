import { CAUSALI, containsAny } from '@nbwms/domain';
import {
  canonicalCursorId,
  canonicalId,
  canonicalLimit,
  isoDate,
  LOCATION_TYPES,
  MAX_CODE_LENGTH,
  STOCK_STATES,
  z,
} from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';

// Read API (design §Obiettivi 5): balances, availability, movements, locations, reservations.
// All need scope `wms:read`; lists are ordered by id so that pagination is deterministic.

export const DEFAULT_PAGE_SIZE = 100;
export const MAX_PAGE_SIZE = 500;
const READ_SCOPE = 'wms:read';
export const RESERVATION_STATES = ['attiva', 'rilasciata', 'consumata'] as const;

/** The big snapshot lists (giacenze, disponibilita) page by keyset cursor. */
export const DEFAULT_SNAPSHOT_PAGE_SIZE = 500;
export const MAX_SNAPSHOT_PAGE_SIZE = 1000;

const id = canonicalId;
/** Free-text search box: a non-blank word or two, never an unbounded string. */
export const searchText = z.string().trim().min(1, 'Scrivi almeno un carattere').max(100);
const page = {
  limite: canonicalLimit(MAX_PAGE_SIZE, DEFAULT_PAGE_SIZE),
  dopo_id: canonicalCursorId.optional(),
};
const snapshotLimit = canonicalLimit(MAX_SNAPSHOT_PAGE_SIZE, DEFAULT_SNAPSHOT_PAGE_SIZE);
const cursorMessage = 'Cursore non valido: usa il valore di cursore_successivo';
const STOCK_CURSOR = /^([1-9]\d{0,15})\.([1-9]\d{0,15})\.(controllo|disponibile|bloccato)$/;
const AVAILABILITY_CURSOR = /^([1-9]\d{0,15})\.([1-9]\d{0,15})$/;

type StockCursor = { idArticolo: number; idUbicazione: number; stato: string };
type AvailabilityCursor = { idArticolo: number; idSede: number };

const stockCursor = z
  .string()
  .regex(STOCK_CURSOR, cursorMessage)
  .transform((value): StockCursor => {
    const [a = '', u = '', stato = ''] = value.split('.');
    return { idArticolo: Number(a), idUbicazione: Number(u), stato };
  })
  .refine(
    (c) => Number.isSafeInteger(c.idArticolo) && Number.isSafeInteger(c.idUbicazione),
    cursorMessage,
  );
const availabilityCursor = z
  .string()
  .regex(AVAILABILITY_CURSOR, cursorMessage)
  .transform((value): AvailabilityCursor => {
    const [a = '', sede = ''] = value.split('.');
    return { idArticolo: Number(a), idSede: Number(sede) };
  })
  .refine(
    (c) => Number.isSafeInteger(c.idArticolo) && Number.isSafeInteger(c.idSede),
    cursorMessage,
  );

export const stockQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  id_ubicazione: id.optional(),
  stato: z.enum(STOCK_STATES).optional(),
  cerca: searchText.optional(),
  limite: snapshotLimit,
  cursore: stockCursor.optional(),
});
export const availabilityQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  cerca: searchText.optional(),
  limite: snapshotLimit,
  cursore: availabilityCursor.optional(),
});
export const movementsQuery = z.strictObject({
  id_articolo: id.optional(),
  id_sede: id.optional(),
  id_ubicazione: id.optional(),
  id_unita_prodotto: id.optional(),
  tipo: z.string().trim().min(1).max(MAX_CODE_LENGTH).optional(),
  causale: z.enum(CAUSALI).optional(),
  dal: isoDate.optional(),
  al: isoDate.optional(),
  /** `asc` (default, backward compatible) or `desc`; `dopo_id` then means "after" in that order. */
  ordine: z.enum(['asc', 'desc']).default('asc'),
  ...page,
});
export const locationsQuery = z.strictObject({
  id_sede: id.optional(),
  tipo: z.enum(LOCATION_TYPES).optional(),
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

export const ok = <T>(dati: T) => ({ ok: true as const, dati });

type Db = RouteDeps['db'];

async function listStock(db: Db, q: z.infer<typeof stockQuery>) {
  let query = db
    .selectFrom('SALDO_STOCK as s')
    .innerJoin('UBICAZIONE as u', 'u.id_ubicazione', 's.id_ubicazione')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 's.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'u.id_sede')
    .select(['s.id_articolo', 's.id_ubicazione', 'u.id_sede', 'u.codice as codice_ubicazione'])
    .select(['s.stato_stock', 's.quantita', 's.aggiornato_il'])
    .select(['a.codice as articolo_codice', 'a.descrizione as articolo_descrizione'])
    .select(['a.serializzato as articolo_serializzato', 'sd.nome as sede_nome'])
    .where('s.quantita', '!=', 0);
  if (q.id_articolo !== undefined) query = query.where('s.id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('u.id_sede', '=', q.id_sede);
  if (q.id_ubicazione !== undefined) query = query.where('s.id_ubicazione', '=', q.id_ubicazione);
  if (q.stato !== undefined) query = query.where('s.stato_stock', '=', q.stato);
  if (q.cerca !== undefined) {
    query = query.where(containsAny(['a.codice', 'a.descrizione'], q.cerca));
  }
  const cursor = q.cursore;
  if (cursor !== undefined) {
    query = query.where(
      sql<boolean>`(s.id_articolo, s.id_ubicazione, s.stato_stock) > (${cursor.idArticolo}, ${cursor.idUbicazione}, ${cursor.stato})`,
    );
  }
  const rows = await query
    .orderBy('s.id_articolo')
    .orderBy('s.id_ubicazione')
    .orderBy('s.stato_stock')
    .limit(q.limite + 1)
    .execute();
  return pageOf(rows, q.limite, (r) => `${r.id_articolo}.${r.id_ubicazione}.${r.stato_stock}`);
}

type Paged<T> = { dati: T[]; cursore_successivo: string | null };

/** Trims the extra look-ahead row and derives the next cursor from the last row kept. */
function pageOf<T>(rows: T[], limit: number, cursorOf: (row: T) => string): Paged<T> {
  const dati = rows.slice(0, limit);
  const last = dati[dati.length - 1];
  const more = rows.length > limit && last !== undefined;
  return { dati, cursore_successivo: more ? cursorOf(last) : null };
}

async function listAvailability(db: Db, q: z.infer<typeof availabilityQuery>) {
  let query = db
    .selectFrom('V_DISPONIBILITA as v')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 'v.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'v.id_sede')
    .selectAll('v')
    .select(['a.codice as articolo_codice', 'a.descrizione as articolo_descrizione'])
    .select(['a.serializzato as articolo_serializzato', 'sd.nome as sede_nome']);
  if (q.id_articolo !== undefined) query = query.where('v.id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('v.id_sede', '=', q.id_sede);
  if (q.cerca !== undefined)
    query = query.where(containsAny(['a.codice', 'a.descrizione'], q.cerca));
  const cursor = q.cursore;
  if (cursor !== undefined) {
    query = query.where(
      sql<boolean>`(v.id_articolo, v.id_sede) > (${cursor.idArticolo}, ${cursor.idSede})`,
    );
  }
  const rows = await query
    .orderBy('v.id_articolo')
    .orderBy('v.id_sede')
    .limit(q.limite + 1)
    .execute();
  return pageOf(rows, q.limite, (r) => `${r.id_articolo}.${r.id_sede}`);
}

async function listMovements(db: Db, q: z.infer<typeof movementsQuery>) {
  let query = db
    .selectFrom('MOVIMENTO_STOCK as m')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 'm.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'm.id_sede')
    .leftJoin('UBICAZIONE as ud', 'ud.id_ubicazione', 'm.id_ubicazione_da')
    .leftJoin('UBICAZIONE as ua', 'ua.id_ubicazione', 'm.id_ubicazione_a')
    .leftJoin('MOVIMENTO_STOCK as storno', 'storno.id_movimento_stornato', 'm.id_movimento')
    .selectAll('m')
    .select(['a.codice as articolo_codice', 'a.descrizione as articolo_descrizione'])
    .select(['ud.codice as ubicazione_da_codice', 'ua.codice as ubicazione_a_codice'])
    .select(['sd.nome as sede_nome', 'storno.id_movimento as stornato_da']);
  if (q.id_articolo !== undefined) query = query.where('m.id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('m.id_sede', '=', q.id_sede);
  if (q.id_unita_prodotto !== undefined) {
    query = query.where('m.id_unita_prodotto', '=', q.id_unita_prodotto);
  }
  if (q.tipo !== undefined) query = query.where('m.tipo', '=', q.tipo);
  if (q.causale !== undefined) query = query.where('m.tipo', '=', q.causale);
  if (q.dal !== undefined) query = query.where('m.registrato_il', '>=', startOf(q.dal));
  if (q.al !== undefined) query = query.where(...endBound(q.al));
  const location = q.id_ubicazione;
  if (location !== undefined) {
    query = query.where((eb) =>
      eb.or([eb('m.id_ubicazione_da', '=', location), eb('m.id_ubicazione_a', '=', location)]),
    );
  }
  const newestFirst = q.ordine === 'desc';
  if (q.dopo_id !== undefined) {
    query = query.where('m.id_movimento', newestFirst ? '<' : '>', q.dopo_id);
  }
  return query
    .orderBy('m.id_movimento', newestFirst ? 'desc' : 'asc')
    .limit(q.limite)
    .execute();
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** First instant of a date, or the instant itself for a full datetime (stored as UTC ISO). */
function startOf(value: string): string {
  return DATE_ONLY.test(value) ? `${value}T00:00:00.000Z` : new Date(value).toISOString();
}

/** Inclusive upper bound: a bare date covers its whole day. */
function endBound(value: string): ['m.registrato_il', '<' | '<=', string] {
  if (!DATE_ONLY.test(value)) return ['m.registrato_il', '<=', new Date(value).toISOString()];
  const next = new Date(Date.parse(`${value}T00:00:00.000Z`) + DAY_MS);
  return ['m.registrato_il', '<', next.toISOString()];
}

async function listLocations(db: Db, q: z.infer<typeof locationsQuery>) {
  let query = db
    .selectFrom('UBICAZIONE as u')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'u.id_sede')
    .selectAll('u')
    .select('sd.nome as sede_nome')
    .select((eb) =>
      eb
        .selectFrom('SALDO_STOCK as s')
        .select((count) => count.fn.count<number>('s.id_articolo').distinct().as('n'))
        .whereRef('s.id_ubicazione', '=', 'u.id_ubicazione')
        .where('s.quantita', '!=', 0)
        .as('articoli_in_giacenza'),
    );
  if (q.id_sede !== undefined) query = query.where('u.id_sede', '=', q.id_sede);
  if (q.tipo !== undefined) query = query.where('u.tipo', '=', q.tipo);
  if (q.attiva !== undefined) query = query.where('u.attiva', '=', Number(q.attiva));
  if (q.dopo_id !== undefined) query = query.where('u.id_ubicazione', '>', q.dopo_id);
  return query.orderBy('u.id_ubicazione').limit(q.limite).execute();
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
  let query = db
    .selectFrom('RISERVA as r')
    .innerJoin('ARTICOLO as a', 'a.id_articolo', 'r.id_articolo')
    .innerJoin('SEDE as sd', 'sd.id_sede', 'r.id_sede')
    .leftJoin('ORDINE_CLIENTE as o', 'o.id_ordine', 'r.id_ordine_cliente')
    .selectAll('r')
    .select(['a.codice as articolo_codice', 'a.descrizione as articolo_descrizione'])
    .select(['sd.nome as sede_nome', 'o.codice as ordine_codice']);
  if (q.id_articolo !== undefined) query = query.where('r.id_articolo', '=', q.id_articolo);
  if (q.id_sede !== undefined) query = query.where('r.id_sede', '=', q.id_sede);
  if (q.id_ordine_cliente !== undefined) {
    query = query.where('r.id_ordine_cliente', '=', q.id_ordine_cliente);
  }
  if (q.stato !== undefined) query = query.where('r.stato', '=', q.stato);
  if (q.dopo_id !== undefined) query = query.where('r.id_riserva', '>', q.dopo_id);
  return query.orderBy('r.id_riserva').limit(q.limite).execute();
}

/** A GET route that needs `wms:read`, validates its query and wraps the result. */
export function readRoute<Q>(
  app: FastifyInstance,
  url: string,
  schema: z.ZodType<Q>,
  load: (query: Q) => Promise<unknown>,
): void {
  app.get(url, async (request) => {
    actorOf(request, READ_SCOPE);
    const result = await load(parseOrThrow(schema, request.query));
    return isPaged(result) ? { ok: true as const, ...result } : ok(result);
  });
}

function isPaged(value: unknown): value is Paged<unknown> {
  return typeof value === 'object' && value !== null && 'cursore_successivo' in value;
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
