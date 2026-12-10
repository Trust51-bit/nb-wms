import { type DatabaseHandle, migrateToLatest, openDatabase } from '@nbwms/db';
import { sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { reconcileBalances, seedDemo } from '../src/index.js';

let handle: DatabaseHandle;
const fakeHash = async (plain: string) => `hash(${plain})`;
const NOW = new Date('2026-12-10T10:00:00Z');

beforeEach(async () => {
  handle = openDatabase(':memory:');
  await migrateToLatest(handle.db);
});
afterEach(async () => {
  await handle.close();
});

async function count(table: string): Promise<number> {
  const result = await sql<{ n: number }>`SELECT COUNT(*) AS n FROM ${sql.table(table)}`.execute(
    handle.db,
  );
  return Number(result.rows[0]?.n);
}

describe('seedDemo', () => {
  it('creates the dataset and is idempotent', async () => {
    const first = await seedDemo(handle.db, { hashPassword: fakeHash }, NOW);
    expect(first).toEqual({ creato: true });
    const counts = {
      sedi: await count('SEDE'),
      ubicazioni: await count('UBICAZIONE'),
      articoli: await count('ARTICOLO'),
      clienti: await count('CLIENTE'),
      fornitori: await count('FORNITORE'),
      ordini: await count('ORDINE_CLIENTE'),
      unita: await count('UNITA_PRODOTTO'),
      movimenti: await count('MOVIMENTO_STOCK'),
      riserve: await count('RISERVA'),
    };
    expect(counts.sedi).toBe(2);
    expect(counts.ubicazioni).toBeGreaterThanOrEqual(120);
    expect(counts.articoli).toBe(25);
    expect(counts.clienti).toBe(3);
    expect(counts.fornitori).toBe(2);
    expect(counts.ordini).toBe(4);
    expect(counts.unita).toBeGreaterThanOrEqual(15);
    expect(counts.movimenti).toBeGreaterThanOrEqual(55);
    expect(counts.riserve).toBe(2);
    const second = await seedDemo(handle.db, { hashPassword: fakeHash }, NOW);
    expect(second).toEqual({ creato: false });
    expect(await count('MOVIMENTO_STOCK')).toBe(counts.movimenti);
    expect(await count('ARTICOLO')).toBe(25);
    const report = await reconcileBalances(handle.db);
    expect(report.divergent).toEqual([]);
  });

  it('seeded data respects invariants', async () => {
    await seedDemo(handle.db, { hashPassword: fakeHash }, NOW);
    const negative = await handle.db
      .selectFrom('SALDO_STOCK')
      .selectAll()
      .where('quantita', '<', 0)
      .execute();
    expect(negative).toEqual([]);
    const states = await handle.db
      .selectFrom('SALDO_STOCK')
      .select('stato_stock')
      .where('quantita', '>', 0)
      .distinct()
      .execute();
    expect(states.map((s) => s.stato_stock).sort()).toEqual([
      'bloccato',
      'controllo',
      'disponibile',
    ]);
    const blocked = await handle.db
      .selectFrom('MOVIMENTO_STOCK')
      .select('motivo_blocco')
      .where('stato_a', '=', 'bloccato')
      .execute();
    expect(blocked.every((m) => m.motivo_blocco !== null)).toBe(true);
    const uncovered = await handle.db
      .selectFrom('ANOMALIA')
      .select('tipo')
      .where('tipo', '=', 'RISERVA_SCOPERTA')
      .execute();
    expect(uncovered.length).toBe(1);
    const serials = await handle.db
      .selectFrom('ARTICOLO_WMS')
      .select('id_articolo')
      .where('gestione', '=', 'seriale')
      .execute();
    expect(serials.length).toBe(5);
  });

  it('resumes on a later day after an interruption without duplicates', async () => {
    await seedDemo(handle.db, { hashPassword: fakeHash }, NOW);
    const before = {
      movimenti: await count('MOVIMENTO_STOCK'),
      ordini: await count('ORDINE_CLIENTE'),
    };
    await handle.db
      .deleteFrom('IMPOSTAZIONE')
      .where('chiave', 'in', ['demo.attivo', 'demo.versione'])
      .execute();
    const later = new Date(NOW.getTime() + 3 * 86_400_000);
    expect(await seedDemo(handle.db, { hashPassword: fakeHash }, later)).toEqual({ creato: true });
    expect(await count('MOVIMENTO_STOCK')).toBe(before.movimenti);
    expect(await count('ORDINE_CLIENTE')).toBe(before.ordini);
    expect((await reconcileBalances(handle.db)).divergent).toEqual([]);
  });

  it('writes the demo users and markers', async () => {
    await seedDemo(handle.db, { hashPassword: fakeHash }, NOW);
    const users = await handle.db
      .selectFrom('UTENTE as u')
      .innerJoin('RUOLO as r', 'r.id_ruolo', 'u.id_ruolo')
      .select(['u.email', 'u.password_hash', 'r.codice as ruolo'])
      .where('u.email', 'like', '%@demo.nbwms')
      .orderBy('u.email')
      .execute();
    expect(users).toEqual([
      { email: 'admin@demo.nbwms', password_hash: 'hash(demo)', ruolo: 'amministratore' },
      { email: 'consulta@demo.nbwms', password_hash: 'hash(demo)', ruolo: 'consultazione' },
      { email: 'logistica@demo.nbwms', password_hash: 'hash(demo)', ruolo: 'logistica' },
      { email: 'magazzino@demo.nbwms', password_hash: 'hash(demo)', ruolo: 'tecnico_magazzino' },
    ]);
    const marks = await handle.db
      .selectFrom('IMPOSTAZIONE')
      .select(['chiave', 'valore'])
      .where('chiave', 'in', ['demo.attivo', 'demo.versione'])
      .orderBy('chiave')
      .execute();
    expect(marks).toEqual([
      { chiave: 'demo.attivo', valore: '1' },
      { chiave: 'demo.versione', valore: '1' },
    ]);
  });
});
