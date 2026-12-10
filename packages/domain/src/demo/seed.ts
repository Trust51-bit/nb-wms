import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import type { Actor } from '@nbwms/shared';
import type { Kysely } from 'kysely';
import { GenerateLocations } from '../commands/locations.js';
import { UpsertMasterData } from '../commands/master-data.js';
import { Reserve } from '../commands/reservations.js';
import { AdjustAuthorized, BlockStock, MoveStock } from '../commands/stock.js';
import { type CommandDef, executeCommand } from '../engine.js';
import {
  ARTICLES,
  CUSTOMERS,
  DEMO_EMAIL_DOMAIN,
  DEMO_PASSWORD,
  DEMO_USERS,
  SERIAL_UNIT_COUNTS,
  SITE_MAIN,
  SITE_SECONDARY,
  SITES,
  SUPPLIERS,
} from './dataset.js';

// Demo database (spec "Dati demo"). Everything goes through executeCommand with a system actor
// and a fixed idempotency key per step, so a seed interrupted halfway resumes without
// duplicates. Exceptions, declared in the spec: UNITA_PRODOTTO rows (no creation command before
// M2) and the demo users. Movements are stamped with the current time: the ledger is the only
// writer of MOVIMENTO_STOCK, so history cannot be back-dated from here.

export const DEMO_VERSION_KEY = 'demo.versione';
export const DEMO_REFERENCE_KEY = 'demo.data_riferimento';
export const DEMO_ACTIVE_KEY = 'demo.attivo';
const DEMO_VERSION = '1';

export type DemoDeps = { hashPassword: (plain: string) => Promise<string> };

const ZONES = ['A', 'B', 'C'] as const;
const BULK_COUNT = ARTICLES.filter((a) => !a.serial).length;
const MS_PER_DAY = 86_400_000;
const CONTROL_ARTICLES = [3, 8, 12, 17];
const BLOCKED_IN_ARTICLES = [5, 14];
const MOVED_ARTICLES = [0, 1, 2, 3, 4, 6];
const BLOCKED_ARTICLES = [7, 9, 11];
const OUT_ARTICLES = [10, 13];
const UNCOVERED_ARTICLE = 16;
const COVERED_ARTICLE = 0;

export async function seedDemo(
  db: Kysely<DB>,
  deps: DemoDeps,
  now: Date = new Date(),
): Promise<{ creato: boolean }> {
  if (await hasMarker(db)) return { creato: false };
  // Dates feed the idempotency fingerprints: keep the first run's reference date on a resume.
  const reference = await referenceDate(db, now);
  const seeder = new Seeder(db, await systemActor(db));
  await seeder.masterData(reference);
  const locations = await seeder.locations();
  await seeder.stock(locations);
  await seeder.reservations(locations);
  await finish(db, deps, reference);
  return { creato: true };
}

async function referenceDate(db: Kysely<DB>, now: Date): Promise<Date> {
  const stored = await db
    .selectFrom('IMPOSTAZIONE')
    .select('valore')
    .where('chiave', '=', DEMO_REFERENCE_KEY)
    .executeTakeFirst();
  if (stored !== undefined) return new Date(JSON.parse(stored.valore) as string);
  await db
    .insertInto('IMPOSTAZIONE')
    .values({
      chiave: DEMO_REFERENCE_KEY,
      valore: JSON.stringify(now.toISOString()),
      descrizione: 'Data di riferimento dei dati demo',
      modificato_il: now.toISOString(),
    })
    .onConflict((oc) => oc.column('chiave').doNothing())
    .execute();
  return now;
}

async function hasMarker(db: Kysely<DB>): Promise<boolean> {
  const row = await db
    .selectFrom('IMPOSTAZIONE')
    .select('valore')
    .where('chiave', '=', DEMO_VERSION_KEY)
    .executeTakeFirst();
  return row !== undefined;
}

async function systemActor(db: Kysely<DB>): Promise<Actor> {
  const user = await db
    .selectFrom('UTENTE')
    .select('id_utente')
    .where('email', '=', SYSTEM_USER_EMAIL)
    .executeTakeFirstOrThrow();
  return { kind: 'sistema', userId: user.id_utente };
}

type Locations = { main: Record<(typeof ZONES)[number], number[]>; secondary: number[] };

const articleId = (index: number) => index + 1;
const bulkQuantity = (index: number) => 10 + ((index * 13) % 90);
const pick = <T>(list: readonly T[], index: number): T => list[index % list.length] as T;

class Seeder {
  private readonly db: Kysely<DB>;
  private readonly actor: Actor;

  constructor(db: Kysely<DB>, actor: Actor) {
    this.db = db;
    this.actor = actor;
  }

  private run<I, O>(def: CommandDef<I, O>, key: string, input: unknown): Promise<O> {
    return executeCommand(
      { db: this.db, actor: this.actor, origin: 'sistema', idempotencyKey: `demo-seed:${key}` },
      def,
      input,
    );
  }

  private upsert(tipo: string, id: number, dati: unknown): Promise<unknown> {
    return this.run(UpsertMasterData, `${tipo}:${id}`, { tipo, id, dati });
  }

  async masterData(now: Date): Promise<void> {
    for (const s of SITES)
      await this.upsert('sedi', s.id, { nome: s.nome, tipo: s.tipo, indirizzo: s.indirizzo });
    for (const s of SUPPLIERS) {
      const { id, ...dati } = s;
      await this.upsert('fornitori', id, dati);
    }
    for (const c of CUSTOMERS) {
      const { id, ...dati } = c;
      await this.upsert('clienti', id, { tipo: 'azienda', stato: 'attivo', ...dati });
    }
    for (const [index, a] of ARTICLES.entries()) {
      await this.upsert('articoli', articleId(index), {
        codice: a.codice,
        descrizione: a.descrizione,
        tipo: 'finito',
        categoria: a.categoria,
        costo: a.costo,
        serializzato: a.serial ? 1 : 0,
        id_fornitore_preferito: (index % SUPPLIERS.length) + 1,
        wms: { gestione: a.serial ? 'seriale' : 'quantita' },
      });
    }
    await this.orders(now);
  }

  private async orders(now: Date): Promise<void> {
    const day = (ago: number) =>
      new Date(now.getTime() - ago * MS_PER_DAY).toISOString().slice(0, 10);
    const line = (id: number, index: number, quantita: number) => ({
      id,
      id_articolo: articleId(index),
      descrizione: ARTICLES[index]?.descrizione ?? '',
      quantita,
    });
    const orders = [
      {
        codice: 'OC-2026-0001',
        id_cliente: 1,
        stato: 'confermato',
        ago: 12,
        righe: [line(1, COVERED_ARTICLE, 5), line(2, 20, 2)],
      },
      {
        codice: 'OC-2026-0002',
        id_cliente: 2,
        stato: 'in_approvvigionamento',
        ago: 9,
        righe: [line(1, UNCOVERED_ARTICLE, 20), line(2, 22, 1)],
      },
      {
        codice: 'OC-2026-0003',
        id_cliente: 3,
        stato: 'pronto',
        ago: 5,
        righe: [line(1, 23, 4), line(2, 11, 4), line(3, 5, 8)],
      },
      {
        codice: 'OC-2026-0004',
        id_cliente: 1,
        stato: 'spedito',
        ago: 2,
        righe: [line(1, 21, 1), line(2, 2, 6)],
      },
    ];
    // Order line ids are global, not per order.
    let lineId = 0;
    for (const [index, o] of orders.entries()) {
      const righe = o.righe.map((r) => {
        lineId += 1;
        return { ...r, id: lineId };
      });
      await this.upsert('ordini-clienti', index + 1, {
        codice: o.codice,
        id_cliente: o.id_cliente,
        id_sede_lavoro: SITE_MAIN,
        stato: o.stato,
        data_ordine: day(o.ago),
        data_promessa: day(o.ago - 14),
        righe,
      });
    }
  }

  async locations(): Promise<Locations> {
    for (const zona of ZONES) {
      await this.run(GenerateLocations, `ubicazioni:${zona}`, {
        id_sede: SITE_MAIN,
        tipo: 'stoccaggio',
        zona,
        corsie: ['1', '2'],
        scaffali: { da: 1, a: 5 },
        livelli: ['1', '2'],
        posizioni: ['1', '2'],
      });
    }
    await this.run(GenerateLocations, 'ubicazioni:BO', {
      id_sede: SITE_SECONDARY,
      tipo: 'stoccaggio',
      zona: 'BO',
      corsie: ['1'],
      scaffali: { da: 1, a: 2 },
      livelli: ['1'],
      posizioni: ['1', '2'],
    });
    const rows = await this.db
      .selectFrom('UBICAZIONE')
      .select(['id_ubicazione', 'id_sede', 'zona'])
      .orderBy('id_ubicazione')
      .execute();
    const inZone = (zona: string, site: number) =>
      rows.filter((r) => r.id_sede === site && r.zona === zona).map((r) => r.id_ubicazione);
    return {
      main: { A: inZone('A', SITE_MAIN), B: inZone('B', SITE_MAIN), C: inZone('C', SITE_MAIN) },
      secondary: inZone('BO', SITE_SECONDARY),
    };
  }

  private adjustIn(
    key: string,
    idArticolo: number,
    loc: number,
    quantita: number,
    stato: string,
    extra: object = {},
  ) {
    return this.run(AdjustAuthorized, key, {
      tipo: 'ADJUSTMENT_IN',
      id_articolo: idArticolo,
      quantita,
      id_ubicazione: loc,
      stato,
      motivo: 'Carico iniziale dati demo',
      ...extra,
    });
  }

  async stock(loc: Locations): Promise<void> {
    await this.bulkStock(loc);
    await this.serialStock(loc);
    for (const [n, index] of MOVED_ARTICLES.entries()) {
      await this.run(MoveStock, `sposta:${index}`, {
        id_articolo: articleId(index),
        quantita: 5,
        id_ubicazione_da: pick(loc.main.A, index * 3),
        id_ubicazione_a: pick(loc.main.B, index * 3 + n + 1),
        stato: 'disponibile',
      });
    }
    for (const [n, index] of BLOCKED_ARTICLES.entries()) {
      await this.run(BlockStock, `blocca:${index}`, {
        id_articolo: articleId(index),
        quantita: 3,
        id_ubicazione: pick(loc.main.A, index * 3),
        stato_da: 'disponibile',
        motivo_blocco: n === 0 ? 'DANNEGGIATO' : 'IN_VERIFICA',
        nota: n === 0 ? 'Scatole schiacciate allo scarico' : 'In attesa di verifica tecnica',
      });
    }
    // Secondary site: a little stock so the site filter has something to show.
    for (const index of [2, 5, 8]) {
      await this.adjustIn(
        `bologna:${index}`,
        articleId(index),
        pick(loc.secondary, index),
        12,
        'disponibile',
      );
    }
  }

  private async bulkStock(loc: Locations): Promise<void> {
    for (let i = 0; i < BULK_COUNT; i += 1) {
      const quantita = bulkQuantity(i);
      await this.adjustIn(
        `carico:${i}:A`,
        articleId(i),
        pick(loc.main.A, i * 3),
        quantita,
        'disponibile',
      );
      if (i % 2 === 0) {
        await this.adjustIn(
          `carico:${i}:B`,
          articleId(i),
          pick(loc.main.B, i * 5),
          quantita,
          'disponibile',
        );
      }
    }
    for (const i of CONTROL_ARTICLES) {
      await this.adjustIn(`controllo:${i}`, articleId(i), pick(loc.main.C, i), 5, 'controllo');
    }
    for (const i of BLOCKED_IN_ARTICLES) {
      await this.adjustIn(`bloccato:${i}`, articleId(i), pick(loc.main.C, i + 7), 2, 'bloccato', {
        motivo_blocco: 'DANNEGGIATO',
      });
    }
  }

  private async serialStock(loc: Locations): Promise<void> {
    const serials = ARTICLES.map((a, index) => ({ a, index })).filter(({ a }) => a.serial);
    let barcode = 0;
    for (const [s, { a, index }] of serials.entries()) {
      const units = SERIAL_UNIT_COUNTS[s] ?? 0;
      for (let u = 0; u < units; u += 1) {
        barcode += 1;
        const idUnita = await this.ensureUnit(articleId(index), barcode, `SN-${a.codice}-${u + 1}`);
        const inControl = s === 1 && u === 0;
        const blocked = s === 2 && u === units - 1;
        await this.run(AdjustAuthorized, `unita:${barcode}`, {
          tipo: 'ADJUSTMENT_IN',
          id_articolo: articleId(index),
          id_unita_prodotto: idUnita,
          quantita: 1,
          id_ubicazione: pick(loc.main.A, 20 + barcode),
          stato: blocked ? 'bloccato' : inControl ? 'controllo' : 'disponibile',
          motivo: 'Carico iniziale dati demo',
          ...(blocked ? { motivo_blocco: 'NON_FUNZIONANTE' } : {}),
        });
      }
    }
  }

  /** Declared exception: serial units have no creation command yet. */
  private async ensureUnit(idArticolo: number, n: number, seriale: string): Promise<number> {
    const barcode = `NBDEMO${String(n).padStart(5, '0')}`;
    const existing = await this.db
      .selectFrom('UNITA_PRODOTTO')
      .select('id_unita_prodotto')
      .where('barcode_interno', '=', barcode)
      .executeTakeFirst();
    if (existing !== undefined) return existing.id_unita_prodotto;
    const row = await this.db
      .insertInto('UNITA_PRODOTTO')
      .values({ id_articolo: idArticolo, barcode_interno: barcode, seriale_produttore: seriale })
      .returning('id_unita_prodotto')
      .executeTakeFirstOrThrow();
    return row.id_unita_prodotto;
  }

  async reservations(loc: Locations): Promise<void> {
    await this.run(Reserve, 'riserva:coperta', {
      id_articolo: articleId(COVERED_ARTICLE),
      id_sede: SITE_MAIN,
      quantita: 5,
      id_ordine_cliente: 1,
    });
    const q = bulkQuantity(UNCOVERED_ARTICLE);
    await this.run(Reserve, 'riserva:scoperta', {
      id_articolo: articleId(UNCOVERED_ARTICLE),
      id_sede: SITE_MAIN,
      quantita: 2 * q - 4,
      id_ordine_cliente: 2,
    });
    // Taking stock out afterwards leaves the second reservation uncovered (C-29 anomaly).
    await this.run(AdjustAuthorized, 'rettifica:scoperta', {
      tipo: 'ADJUSTMENT_OUT',
      id_articolo: articleId(UNCOVERED_ARTICLE),
      quantita: q - 2,
      id_ubicazione: pick(loc.main.A, UNCOVERED_ARTICLE * 3),
      stato: 'disponibile',
      motivo: 'Rettifica inventariale: merce non trovata',
    });
    for (const [n, index] of OUT_ARTICLES.entries()) {
      await this.run(AdjustAuthorized, `rettifica:${index}`, {
        tipo: 'ADJUSTMENT_OUT',
        id_articolo: articleId(index),
        quantita: 2 + n,
        id_ubicazione: pick(loc.main.A, index * 3),
        stato: 'disponibile',
        motivo: 'Rettifica inventariale demo',
      });
    }
  }
}

/** Users and markers last, in one transaction: the markers say the seed is complete. */
async function finish(db: Kysely<DB>, deps: DemoDeps, now: Date): Promise<void> {
  const passwordHash = await deps.hashPassword(DEMO_PASSWORD);
  await db.transaction().execute(async (trx) => {
    for (const user of DEMO_USERS) {
      const email = `${user.account}@${DEMO_EMAIL_DOMAIN}`;
      const present = await trx
        .selectFrom('UTENTE')
        .select('id_utente')
        .where('email', '=', email)
        .executeTakeFirst();
      if (present !== undefined) continue;
      const role = await trx
        .selectFrom('RUOLO')
        .select('id_ruolo')
        .where('codice', '=', user.ruolo)
        .executeTakeFirstOrThrow();
      await trx
        .insertInto('UTENTE')
        .values({
          nome: user.nome,
          cognome: user.cognome,
          email,
          password_hash: passwordHash,
          id_ruolo: role.id_ruolo,
        })
        .execute();
    }
    const modificato_il = now.toISOString();
    await trx
      .insertInto('IMPOSTAZIONE')
      .values([
        {
          chiave: DEMO_ACTIVE_KEY,
          valore: '1',
          descrizione: 'Database dimostrativo: credenziali demo ammesse',
          modificato_il,
        },
        {
          chiave: DEMO_VERSION_KEY,
          valore: DEMO_VERSION,
          descrizione: 'Versione dei dati demo',
          modificato_il,
        },
      ])
      .onConflict((oc) => oc.column('chiave').doNothing())
      .execute();
  });
}
