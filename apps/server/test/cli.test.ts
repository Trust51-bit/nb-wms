import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { migrateToLatest, openDatabase } from '@nbwms/db';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authenticate } from '../src/auth.js';
import { main } from '../src/cli.js';

let dir: string;
let dbPath: string;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nbwms-cli-'));
  dbPath = join(dir, 'nbwms.sqlite');
  // CLI commands never create a database (only `serve` does): start from an existing one.
  await withDb(async () => {});
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

async function run(args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, {
    env: { NBWMS_DB: dbPath },
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  });
  return { code, out: out.join('\n'), err: err.join('\n') };
}

async function withDb<T>(fn: (db: ReturnType<typeof openDatabase>['db']) => Promise<T>) {
  const handle = openDatabase(dbPath);
  try {
    await migrateToLatest(handle.db);
    return await fn(handle.db);
  } finally {
    await handle.close();
  }
}

describe('nbwms token', () => {
  it('token crea prints a token that authenticates', async () => {
    const res = await run([
      'token',
      'crea',
      '--nome',
      'crm',
      '--ambiti',
      'wms:read,wms:anagrafiche',
    ]);
    expect(res.code).toBe(0);
    const token = res.out.match(/nbw_[A-Za-z0-9_-]{43}/)?.[0];
    expect(token).toBeDefined();
    const actor = await withDb((db) => authenticate(db, `Bearer ${token}`));
    expect(actor.scopes).toEqual(['wms:read', 'wms:anagrafiche']);
    const user = await withDb((db) =>
      db
        .selectFrom('UTENTE')
        .select(['email', 'password_hash'])
        .where('id_utente', '=', actor.userId)
        .executeTakeFirstOrThrow(),
    );
    expect(user).toEqual({ email: 'integrazione-crm@nbwms.local', password_hash: '!' });
  });

  it('token crea reuses the technical user and accepts --scade', async () => {
    await run(['token', 'crea', '--nome', 'crm', '--ambiti', 'wms:read']);
    const res = await run([
      'token',
      'crea',
      '--nome',
      'crm',
      '--ambiti',
      'wms:read',
      '--scade',
      '2999-01-31',
    ]);
    expect(res.code).toBe(0);
    const rows = await withDb((db) =>
      db.selectFrom('TOKEN_ACCESSO').select(['id_utente_tecnico', 'scade_il']).execute(),
    );
    expect(new Set(rows.map((r) => r.id_utente_tecnico)).size).toBe(1);
    expect(rows[1]?.scade_il).toMatch(/^2999-01-31T23:59:59/);
  });

  it('token crea --scade rejects a date that is not in the future', async () => {
    const res = await run([
      'token',
      'crea',
      '--nome',
      'crm',
      '--ambiti',
      'wms:read',
      '--scade',
      '2020-01-01',
    ]);
    expect(res.code).toBe(2);
    expect(res.err).toMatch(/futuro/);
  });

  it('token elenco lists tokens without the token or its hash', async () => {
    const created = await run(['token', 'crea', '--nome', 'crm', '--ambiti', 'wms:read']);
    const token = created.out.match(/nbw_[A-Za-z0-9_-]{43}/)?.[0] ?? 'missing';
    const res = await run(['token', 'elenco']);
    expect(res.code).toBe(0);
    expect(res.out).toContain('crm');
    expect(res.out).not.toContain(token);
    expect(res.out).not.toMatch(/[0-9a-f]{64}/);
  });

  it('token revoca disables the token', async () => {
    const created = await run(['token', 'crea', '--nome', 'crm', '--ambiti', 'wms:read']);
    const token = created.out.match(/nbw_[A-Za-z0-9_-]{43}/)?.[0];
    const id = await withDb(async (db) => {
      const row = await db.selectFrom('TOKEN_ACCESSO').select('id_token').executeTakeFirstOrThrow();
      return row.id_token;
    });
    const res = await run(['token', 'revoca', String(id)]);
    expect(res.code).toBe(0);
    await expect(withDb((db) => authenticate(db, `Bearer ${token}`))).rejects.toMatchObject({
      code: 'NON_AUTENTICATO',
    });
  });

  it('bad arguments → exit 2 with an Italian message', async () => {
    expect((await run(['token', 'crea', '--nome', 'crm'])).code).toBe(2);
    expect((await run(['token', 'crea', '--nome', 'crm', '--ambiti', 'wms:volare'])).code).toBe(2);
    expect(
      (await run(['token', 'crea', '--nome', 'x', '--ambiti', 'wms:read', '--scade', '31/01/2027']))
        .code,
    ).toBe(2);
    expect((await run(['token', 'revoca', 'abc'])).code).toBe(2);
    const unknown = await run(['vola']);
    expect(unknown.code).toBe(2);
    expect(unknown.err).toMatch(/Comando sconosciuto/);
  });
});

describe('nbwms verifica-saldi', () => {
  it('exits 0 when balances match the ledger', async () => {
    const res = await run(['verifica-saldi']);
    expect(res.code).toBe(0);
    expect(res.out).toMatch(/nessuna divergenza/i);
  });

  it('exits 1 when a balance diverges', async () => {
    await withDb(async (db) => {
      const site = await db
        .insertInto('SEDE')
        .values({ nome: 'S', tipo: 'centrale' })
        .returning('id_sede')
        .executeTakeFirstOrThrow();
      const loc = await db
        .insertInto('UBICAZIONE')
        .values({ id_sede: site.id_sede, codice: 'X', descrizione: 'X', tipo: 'stoccaggio' })
        .returning('id_ubicazione')
        .executeTakeFirstOrThrow();
      const art = await db
        .insertInto('ARTICOLO')
        .values({ codice: 'A', descrizione: 'A', serializzato: 0 })
        .returning('id_articolo')
        .executeTakeFirstOrThrow();
      // Deliberate tampering to simulate a corrupted balance (S22).
      await db
        .insertInto('SALDO_STOCK')
        .values({
          id_articolo: art.id_articolo,
          id_ubicazione: loc.id_ubicazione,
          stato_stock: 'disponibile',
          quantita: 5,
        })
        .execute();
    });
    const res = await run(['verifica-saldi']);
    expect(res.code).toBe(1);
    expect(res.out).toMatch(/1 divergenz/);
  });
});
