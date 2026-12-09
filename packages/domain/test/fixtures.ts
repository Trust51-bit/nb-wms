import { type DatabaseHandle, type DB, migrateToLatest, openDatabase } from '@nbwms/db';
import type { Actor } from '@nbwms/shared';
import type { Kysely } from 'kysely';
import { applyMovements, type Stato } from '../src/index.js';

/** Locations created by the fixture (all in the main site unless stated otherwise). */
export interface FixtureLocations {
  readonly receiving: number;
  readonly shelfA: number;
  readonly shelfB: number;
  readonly quarantine: number;
  /** Active but locked (e.g. during an inventory). */
  readonly locked: number;
  /** Deactivated. */
  readonly inactive: number;
  /** Shelf in the second site. */
  readonly otherSite: number;
}

export interface Fixture {
  readonly handle: DatabaseHandle;
  readonly db: Kysely<DB>;
  readonly siteId: number;
  readonly otherSiteId: number;
  readonly locations: FixtureLocations;
  /** `bulk` is managed by quantity, `serial` by individual unit. */
  readonly articles: { readonly bulk: number; readonly serial: number };
  /** A `tecnico_magazzino` user. */
  readonly technicianId: number;
  /** Actor for the technician. */
  readonly actor: Actor;
}

/** Opens a migrated in-memory database seeded with sites, locations, articles and a technician. */
export async function createFixture(): Promise<Fixture> {
  const handle = openDatabase(':memory:');
  await migrateToLatest(handle.db);
  const db = handle.db;
  const siteId = await insertSite(db, 'Centrale', 'centrale');
  const otherSiteId = await insertSite(db, 'Filiale', 'locale');
  const locations: FixtureLocations = {
    receiving: await insertLocation(db, siteId, 'RIC-01', 'ricevimento'),
    shelfA: await insertLocation(db, siteId, 'A-01-01', 'stoccaggio'),
    shelfB: await insertLocation(db, siteId, 'A-01-02', 'stoccaggio'),
    quarantine: await insertLocation(db, siteId, 'QUAR-01', 'quarantena'),
    locked: await insertLocation(db, siteId, 'A-09-01', 'stoccaggio', { bloccata: 1 }),
    inactive: await insertLocation(db, siteId, 'A-09-02', 'stoccaggio', { attiva: 0 }),
    otherSite: await insertLocation(db, otherSiteId, 'B-01-01', 'stoccaggio'),
  };
  const articles = {
    bulk: await insertArticle(db, 'VITI-M4', 'quantita'),
    serial: await insertArticle(db, 'NB-PC-01', 'seriale'),
  };
  const technicianId = await insertTechnician(db, siteId);
  const actor: Actor = { kind: 'utente', userId: technicianId, role: 'tecnico_magazzino' };
  return { handle, db, siteId, otherSiteId, locations, articles, technicianId, actor };
}

async function insertSite(db: Kysely<DB>, nome: string, tipo: string): Promise<number> {
  const row = await db
    .insertInto('SEDE')
    .values({ nome, tipo })
    .returning('id_sede')
    .executeTakeFirstOrThrow();
  return row.id_sede;
}

async function insertLocation(
  db: Kysely<DB>,
  idSede: number,
  codice: string,
  tipo: string,
  flags: { attiva?: number; bloccata?: number } = {},
): Promise<number> {
  const row = await db
    .insertInto('UBICAZIONE')
    .values({ id_sede: idSede, codice, descrizione: codice, tipo, ...flags })
    .returning('id_ubicazione')
    .executeTakeFirstOrThrow();
  return row.id_ubicazione;
}

async function insertArticle(
  db: Kysely<DB>,
  codice: string,
  gestione: 'quantita' | 'seriale',
): Promise<number> {
  const row = await db
    .insertInto('ARTICOLO')
    .values({ codice, descrizione: codice, serializzato: gestione === 'seriale' ? 1 : 0 })
    .returning('id_articolo')
    .executeTakeFirstOrThrow();
  await db.insertInto('ARTICOLO_WMS').values({ id_articolo: row.id_articolo, gestione }).execute();
  return row.id_articolo;
}

async function insertTechnician(db: Kysely<DB>, idSede: number): Promise<number> {
  const role = await db
    .selectFrom('RUOLO')
    .select('id_ruolo')
    .where('codice', '=', 'tecnico_magazzino')
    .executeTakeFirstOrThrow();
  const row = await db
    .insertInto('UTENTE')
    .values({
      nome: 'Tecnico',
      cognome: 'Prova',
      email: 'tecnico@nbwms.test',
      password_hash: '!',
      id_ruolo: role.id_ruolo,
      id_sede: idSede,
    })
    .returning('id_utente')
    .executeTakeFirstOrThrow();
  return row.id_utente;
}

let unitCounter = 0;

/** Creates a serial unit that is not in stock yet (no location, no state). */
export async function createUnit(db: Kysely<DB>, idArticolo: number): Promise<number> {
  unitCounter += 1;
  const row = await db
    .insertInto('UNITA_PRODOTTO')
    .values({
      id_articolo: idArticolo,
      barcode_interno: `NB${String(unitCounter).padStart(8, '0')}`,
    })
    .returning('id_unita_prodotto')
    .executeTakeFirstOrThrow();
  return row.id_unita_prodotto;
}

/** Reads one balance row's quantity (0 when the row is missing). */
export async function balanceOf(
  db: Kysely<DB>,
  idArticolo: number,
  idUbicazione: number,
  stato: Stato,
): Promise<number> {
  const row = await db
    .selectFrom('SALDO_STOCK')
    .select('quantita')
    .where('id_articolo', '=', idArticolo)
    .where('id_ubicazione', '=', idUbicazione)
    .where('stato_stock', '=', stato)
    .executeTakeFirst();
  return row?.quantita ?? 0;
}

let seedCounter = 0;

/** Puts stock in place through the ledger (ADJUSTMENT_IN), as M1 does for initial stock. */
export async function seedStock(
  fx: Fixture,
  stock: {
    idArticolo: number;
    idUbicazione: number;
    stato: Stato;
    quantita: number;
    idUnitaProdotto?: number;
  },
): Promise<void> {
  seedCounter += 1;
  const ctx = {
    actor: fx.actor,
    origin: 'sistema' as const,
    idempotencyKey: `seed-${seedCounter}`,
  };
  await fx.db.transaction().execute((trx) =>
    applyMovements(trx, ctx, [
      {
        tipo: 'ADJUSTMENT_IN',
        idArticolo: stock.idArticolo,
        quantita: stock.quantita,
        idUbicazioneA: stock.idUbicazione,
        statoA: stock.stato,
        ...(stock.idUnitaProdotto === undefined ? {} : { idUnitaProdotto: stock.idUnitaProdotto }),
        ...(stock.stato === 'bloccato' ? { motivoBlocco: 'QUARANTENA' } : {}),
      },
    ]),
  );
}

let userCounter = 0;

/** Creates an active user with the given role in the main site and returns its actor. */
export async function createActor(fx: Fixture, role: NonNullable<Actor['role']>): Promise<Actor> {
  userCounter += 1;
  const ruolo = await fx.db
    .selectFrom('RUOLO')
    .select('id_ruolo')
    .where('codice', '=', role)
    .executeTakeFirstOrThrow();
  const row = await fx.db
    .insertInto('UTENTE')
    .values({
      nome: role,
      cognome: `Prova${userCounter}`,
      email: `${role}${userCounter}@nbwms.test`,
      password_hash: '!',
      id_ruolo: ruolo.id_ruolo,
      id_sede: fx.siteId,
    })
    .returning('id_utente')
    .executeTakeFirstOrThrow();
  return { kind: 'utente', userId: row.id_utente, role };
}

/** Creates a customer order (with its customer) in the main site and returns the order id. */
export async function createOrder(fx: Fixture, codice: string): Promise<number> {
  const cliente = await fx.db
    .insertInto('CLIENTE')
    .values({ tipo: 'azienda', ragione_sociale: `Cliente ${codice}` })
    .returning('id_cliente')
    .executeTakeFirstOrThrow();
  const row = await fx.db
    .insertInto('ORDINE_CLIENTE')
    .values({ codice, id_cliente: cliente.id_cliente, id_sede_lavoro: fx.siteId })
    .returning('id_ordine')
    .executeTakeFirstOrThrow();
  return row.id_ordine;
}
