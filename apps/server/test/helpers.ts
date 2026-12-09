import {
  type DatabaseHandle,
  type DB,
  migrateToLatest,
  openDatabase,
  SYSTEM_USER_EMAIL,
} from '@nbwms/db';
import { AdjustAuthorized, executeCommand } from '@nbwms/domain';
import type { Scope } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { buildApp } from '../src/app.js';
import { createToken, ensureTechnicalUser } from '../src/auth.js';
import { loadConfig, type ServerConfig } from '../src/config.js';

export const ALLOWED_ORIGIN = 'http://localhost:5173';

export interface TestContext {
  readonly handle: DatabaseHandle;
  readonly db: Kysely<DB>;
  readonly app: FastifyInstance;
  readonly config: ServerConfig;
  readonly siteId: number;
  readonly otherSiteId: number;
  readonly shelfA: number;
  readonly shelfB: number;
  readonly otherShelf: number;
  readonly articleId: number;
  readonly otherArticleId: number;
  readonly committed: { count: number };
  close(): Promise<void>;
}

/** Migrated in-memory database with two sites, three shelves, two articles and the app. */
export async function createTestContext(
  options: { onCommitted?: () => void } = {},
): Promise<TestContext> {
  const handle = openDatabase(':memory:');
  await migrateToLatest(handle.db);
  const db = handle.db;
  const siteId = await insertSite(db, 'Centrale');
  const otherSiteId = await insertSite(db, 'Filiale');
  const shelfA = await insertLocation(db, siteId, 'A-01-01');
  const shelfB = await insertLocation(db, siteId, 'A-01-02');
  const otherShelf = await insertLocation(db, otherSiteId, 'B-01-01');
  const articleId = await insertArticle(db, 'VITI-M4');
  const otherArticleId = await insertArticle(db, 'DADI-M4');
  const config = loadConfig(undefined, { NBWMS_ALLOWED_ORIGINS: ALLOWED_ORIGIN });
  const committed = { count: 0 };
  const onCommitted =
    options.onCommitted ??
    (() => {
      committed.count += 1;
    });
  const app = buildApp({ db, config, onCommitted });
  await app.ready();
  const close = async () => {
    await app.close();
    await handle.close();
  };
  return {
    handle,
    db,
    app,
    config,
    siteId,
    otherSiteId,
    shelfA,
    shelfB,
    otherShelf,
    articleId,
    otherArticleId,
    committed,
    close,
  };
}

let tokenCounter = 0;

/** Creates an integration token with the given scopes and returns its clear value. */
export async function tokenWith(
  db: Kysely<DB>,
  ambiti: readonly Scope[],
  scadeIl?: string,
): Promise<{ id: number; token: string }> {
  tokenCounter += 1;
  const nome = `prova${tokenCounter}`;
  const idUtenteTecnico = await ensureTechnicalUser(db, nome);
  return createToken(db, {
    nome,
    tipo: 'integrazione',
    ambiti,
    idUtenteTecnico,
    ...(scadeIl === undefined ? {} : { scadeIl }),
  });
}

export const bearer = (token: string) => ({ authorization: `Bearer ${token}` });

let seedCounter = 0;

/** Puts available stock in place through AdjustAuthorized run by the system user. */
export async function seedStock(
  db: Kysely<DB>,
  idArticolo: number,
  idUbicazione: number,
  quantita: number,
): Promise<void> {
  seedCounter += 1;
  const system = await db
    .selectFrom('UTENTE')
    .select('id_utente')
    .where('email', '=', SYSTEM_USER_EMAIL)
    .executeTakeFirstOrThrow();
  await executeCommand(
    {
      db,
      actor: { kind: 'sistema', userId: system.id_utente },
      origin: 'sistema',
      idempotencyKey: `seed-${seedCounter}`,
    },
    AdjustAuthorized,
    {
      tipo: 'ADJUSTMENT_IN',
      id_articolo: idArticolo,
      quantita,
      id_ubicazione: idUbicazione,
      stato: 'disponibile',
      motivo: 'giacenza iniziale',
    },
  );
}

async function insertSite(db: Kysely<DB>, nome: string): Promise<number> {
  const row = await db
    .insertInto('SEDE')
    .values({ nome, tipo: 'centrale' })
    .returning('id_sede')
    .executeTakeFirstOrThrow();
  return row.id_sede;
}

async function insertLocation(db: Kysely<DB>, idSede: number, codice: string): Promise<number> {
  const row = await db
    .insertInto('UBICAZIONE')
    .values({ id_sede: idSede, codice, descrizione: codice, tipo: 'stoccaggio' })
    .returning('id_ubicazione')
    .executeTakeFirstOrThrow();
  return row.id_ubicazione;
}

async function insertArticle(db: Kysely<DB>, codice: string): Promise<number> {
  const row = await db
    .insertInto('ARTICOLO')
    .values({ codice, descrizione: codice, serializzato: 0 })
    .returning('id_articolo')
    .executeTakeFirstOrThrow();
  await db
    .insertInto('ARTICOLO_WMS')
    .values({ id_articolo: row.id_articolo, gestione: 'quantita' })
    .execute();
  return row.id_articolo;
}
