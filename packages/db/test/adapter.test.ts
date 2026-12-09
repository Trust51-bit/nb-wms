import { DatabaseSync } from 'node:sqlite';
import { type Kysely, sql } from 'kysely';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createKysely, DbError, toDbError } from '../src/index.js';

interface TestDb {
  t: { id: number | null; a: string | null; b: number | null };
}

describe('createKysely on node:sqlite', () => {
  let raw: DatabaseSync;
  let db: Kysely<TestDb>;

  beforeEach(() => {
    raw = new DatabaseSync(':memory:');
    raw.exec(`PRAGMA foreign_keys = ON;
      CREATE TABLE p (id INTEGER PRIMARY KEY);
      CREATE TABLE t (id INTEGER PRIMARY KEY, a TEXT UNIQUE, b INTEGER CHECK (b IS NULL OR b >= 0),
                      p INTEGER REFERENCES p(id));`);
    db = createKysely<TestDb>(raw);
  });

  afterEach(async () => {
    await db.destroy();
  });

  it('inserts and selects rows, returning the insert id', async () => {
    const result = await db.insertInto('t').values({ a: 'x', b: 1 }).executeTakeFirstOrThrow();
    expect(result.insertId).toBe(1n);
    const rows = await db.selectFrom('t').select(['a', 'b']).execute();
    expect(rows).toEqual([{ a: 'x', b: 1 }]);
  });

  it('supports INSERT ... RETURNING', async () => {
    const row = await db
      .insertInto('t')
      .values({ a: 'r' })
      .returning('id')
      .executeTakeFirstOrThrow();
    expect(row.id).toBe(1);
  });

  it('stores booleans as 1/0', async () => {
    const row = await sql<{ a: number; b: number }>`select ${true} as a, ${false} as b`.execute(db);
    expect(row.rows[0]).toEqual({ a: 1, b: 0 });
  });

  it('stores a Date as an ISO 8601 UTC string instead of NULL', async () => {
    const row = await sql<{ d: string }>`select ${new Date('2026-12-09T10:00:00Z')} as d`.execute(
      db,
    );
    expect(row.rows[0]?.d).toBe('2026-12-09T10:00:00.000Z');
  });

  it('rejects an undefined parameter instead of writing NULL', async () => {
    await expect(sql`select ${undefined} as u`.execute(db)).rejects.toThrow(DbError);
    await expect(sql`select ${undefined} as u`.execute(db)).rejects.toThrow(/undefined/);
  });

  it.each([
    ['a plain object', {}],
    ['an array', [1, 2]],
    ['NaN', Number.NaN],
    ['Infinity', Number.POSITIVE_INFINITY],
    ['an invalid Date', new Date('not a date')],
    ['a bigint beyond 2^53', 2n ** 60n],
  ])('rejects %s as a parameter with DB_INVALID_PARAMETER', async (_label, value) => {
    const error = await sql`insert into t (a, b) values (${value}, ${2})`
      .execute(db)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).code).toBe('DB_INVALID_PARAMETER');
    expect((error as DbError).message).toContain('#1');
    expect(await db.selectFrom('t').selectAll().execute()).toEqual([]);
  });

  it('accepts a safe bigint and a Uint8Array', async () => {
    const row = await sql<{
      n: number;
      len: number;
    }>`select ${123n} as n, length(${new Uint8Array([1, 2, 3])}) as len`.execute(db);
    expect(row.rows[0]).toEqual({ n: 123, len: 3 });
  });

  it('fails fast instead of hanging when the outer handle is used inside a transaction', async () => {
    const outcome = await db
      .transaction()
      .execute(async () => {
        await db.selectFrom('t').selectAll().execute();
      })
      .catch((e: unknown) => e);
    expect(outcome).toBeInstanceOf(DbError);
    expect((outcome as DbError).code).toBe('DB_REENTRANT_CONNECTION');
    expect(await db.selectFrom('t').selectAll().execute()).toEqual([]);
  });

  it('rolls back a failing transaction', async () => {
    await expect(
      db.transaction().execute(async (trx) => {
        await trx.insertInto('t').values({ a: 'x' }).execute();
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await db.selectFrom('t').selectAll().execute()).toEqual([]);
  });

  it('commits a successful transaction', async () => {
    await db.transaction().execute(async (trx) => {
      await trx.insertInto('t').values({ a: 'x' }).execute();
    });
    expect(await db.selectFrom('t').select('a').execute()).toEqual([{ a: 'x' }]);
  });

  it('starts transactions with BEGIN IMMEDIATE', async () => {
    const executed: string[] = [];
    const original = raw.prepare.bind(raw);
    raw.prepare = ((text: string) => {
      executed.push(text.trim().toLowerCase());
      return original(text);
    }) as typeof raw.prepare;
    await db.transaction().execute(async (trx) => {
      await trx.selectFrom('t').selectAll().execute();
    });
    expect(executed[0]).toBe('begin immediate');
  });

  it('serializes concurrent transactions on the single connection', async () => {
    const slow = (a: string) =>
      db.transaction().execute(async (trx) => {
        await trx.insertInto('t').values({ a }).execute();
        await new Promise((resolve) => setTimeout(resolve, 10));
        await trx
          .insertInto('t')
          .values({ a: `${a}2` })
          .execute();
      });
    await Promise.all([slow('x'), slow('y')]);
    const rows = await db.selectFrom('t').select('a').orderBy('id').execute();
    expect(rows.map((r) => r.a)).toEqual(['x', 'x2', 'y', 'y2']);
  });

  it.each([
    ['UNIQUE', "insert into t (a) values ('dup'), ('dup')", 'SQLITE_CONSTRAINT_UNIQUE'],
    ['FOREIGN KEY', 'insert into t (p) values (99)', 'SQLITE_CONSTRAINT_FOREIGNKEY'],
    ['CHECK', 'insert into t (b) values (-1)', 'SQLITE_CONSTRAINT_CHECK'],
  ])('reports a %s violation with the SQLite extended code', async (_kind, statement, code) => {
    const error = await sql
      .raw(statement)
      .execute(db)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(DbError);
    expect((error as DbError).code).toBe(code);
    expect((error as DbError).message).toMatch(/constraint failed/i);
  });

  it('A3-M-9 keeps the real cause when SQLite already rolled the transaction back (disk full)', async () => {
    // SQLITE_FULL and friends make SQLite roll back by itself: Kysely's own ROLLBACK then fails
    // with "cannot rollback - no transaction is active", which used to hide the real error.
    const failure = new Error('disco pieno (causa reale)');
    const outcome = await db
      .transaction()
      .execute(async (trx) => {
        await sql`rollback`.execute(trx);
        throw failure;
      })
      .catch((error: unknown) => error);
    expect(outcome).toBe(failure);
  });

  it('A3-I-5 names the SQLite codes behind open failures', () => {
    const named = (errcode: number) => toDbError(Object.assign(new Error('x'), { errcode })).code;
    expect(named(14)).toBe('SQLITE_CANTOPEN');
    expect(named(26)).toBe('SQLITE_NOTADB');
    expect(named(11)).toBe('SQLITE_CORRUPT');
    expect(named(8)).toBe('SQLITE_READONLY');
    expect(named(13)).toBe('SQLITE_FULL');
    expect(named(3338)).toBe('SQLITE_IOERR'); // extended codes fall back to their primary code
  });
});
