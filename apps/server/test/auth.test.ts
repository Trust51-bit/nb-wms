import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { authenticate, createToken, listTokens, revokeToken } from '../src/auth.js';
import {
  ALLOWED_ORIGIN,
  bearer,
  createTestContext,
  type TestContext,
  tokenWith,
} from './helpers.js';

let ctx: TestContext;

beforeEach(async () => {
  ctx = await createTestContext();
});

afterEach(async () => {
  await ctx.close();
});

const PAST = '2020-01-01T00:00:00.000Z';
const FUTURE = '2999-12-31T23:59:59.999Z';

async function getStock(headers: Record<string, string>) {
  return ctx.app.inject({ method: 'GET', url: '/api/v1/giacenze', headers });
}

function expectUnauthenticated(res: { statusCode: number; json: () => unknown }) {
  expect(res.statusCode).toBe(401);
  expect(res.json()).toMatchObject({ ok: false, errore: { codice: 'NON_AUTENTICATO' } });
}

describe('createToken / authenticate', () => {
  it('a valid token authenticates as an integration actor with its scopes', async () => {
    const { id, token } = await tokenWith(ctx.db, ['wms:read', 'wms:anagrafiche']);
    expect(token).toMatch(/^nbw_[A-Za-z0-9_-]{43}$/);
    const actor = await authenticate(ctx.db, `Bearer ${token}`);
    expect(actor).toMatchObject({
      kind: 'integrazione',
      tokenId: id,
      scopes: ['wms:read', 'wms:anagrafiche'],
    });
    expect(actor.userId).toBeGreaterThan(0);
  });

  it('stores only the SHA-256 hash, never the token', async () => {
    const { id, token } = await tokenWith(ctx.db, ['wms:read']);
    const row = await ctx.db
      .selectFrom('TOKEN_ACCESSO')
      .selectAll()
      .where('id_token', '=', id)
      .executeTakeFirstOrThrow();
    expect(row.hash_token).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(token);
  });

  it('rejects unknown scopes', async () => {
    await expect(
      createToken(ctx.db, {
        nome: 'x',
        tipo: 'integrazione',
        ambiti: ['wms:volare' as never],
        idUtenteTecnico: 1,
      }),
    ).rejects.toMatchObject({ code: 'ERRORE_VALIDAZIONE' });
  });

  it('listTokens never exposes the hash', async () => {
    await tokenWith(ctx.db, ['wms:read']);
    const tokens = await listTokens(ctx.db);
    expect(tokens).toHaveLength(1);
    expect(tokens[0]).not.toHaveProperty('hash_token');
    expect(JSON.stringify(tokens)).not.toMatch(/[0-9a-f]{64}/);
  });
});

describe('HTTP authentication', () => {
  it('valid token → 200', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read'], FUTURE);
    const res = await getStock(bearer(token));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ ok: true, dati: [], cursore_successivo: null });
  });

  it('missing Authorization → 401 NON_AUTENTICATO', async () => {
    expectUnauthenticated(await getStock({}));
  });

  it('expired token → 401 NON_AUTENTICATO', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read'], PAST);
    expectUnauthenticated(await getStock(bearer(token)));
  });

  it('revoked token → 401 NON_AUTENTICATO', async () => {
    const { id, token } = await tokenWith(ctx.db, ['wms:read']);
    await revokeToken(ctx.db, id);
    expectUnauthenticated(await getStock(bearer(token)));
  });

  it('token of a deactivated technical user → 401', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read']);
    const actor = await authenticate(ctx.db, `Bearer ${token}`);
    await ctx.db
      .updateTable('UTENTE')
      .set({ attivo: 0 })
      .where('id_utente', '=', actor.userId)
      .execute();
    expectUnauthenticated(await getStock(bearer(token)));
  });

  it.each([
    ['unknown token', 'Bearer nbw_AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA'],
    ['wrong scheme', 'Basic dXNlcjpwYXNz'],
    ['lowercase scheme', 'bearer nbw_x'],
    ['no token', 'Bearer '],
    ['double space', 'Bearer  nbw_x'],
    ['trailing garbage', 'Bearer nbw_x y'],
  ])('malformed or unknown (%s) → 401', async (_label, header) => {
    expectUnauthenticated(await getStock({ authorization: header }));
  });

  it('a token without wms:read cannot read → 403 NON_AUTORIZZATO', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:anagrafiche']);
    const res = await getStock(bearer(token));
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ ok: false, errore: { codice: 'NON_AUTORIZZATO' } });
  });
});

describe('Origin', () => {
  it('an Origin that is not allowed → 403 even with a valid token', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read']);
    const res = await getStock({ ...bearer(token), origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toMatchObject({ ok: false, errore: { codice: 'NON_AUTORIZZATO' } });
  });

  it('an allowed Origin passes', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read']);
    const res = await getStock({ ...bearer(token), origin: ALLOWED_ORIGIN });
    expect(res.statusCode).toBe(200);
  });

  it('a foreign Origin is rejected before authentication', async () => {
    const res = await getStock({ origin: 'https://evil.example' });
    expect(res.statusCode).toBe(403);
  });
});

describe('Review Focus 3: no response leaks hash_token', () => {
  it('no API response contains hash_token or the stored hash', async () => {
    const { id, token } = await tokenWith(ctx.db, ['wms:read']);
    const row = await ctx.db
      .selectFrom('TOKEN_ACCESSO')
      .select('hash_token')
      .where('id_token', '=', id)
      .executeTakeFirstOrThrow();
    const urls = [
      '/api/v1/giacenze',
      '/api/v1/disponibilita',
      '/api/v1/movimenti',
      '/api/v1/ubicazioni',
      '/api/v1/riserve',
      '/api/v1/openapi.json',
      '/api/v1/inesistente',
    ];
    for (const url of urls) {
      const res = await ctx.app.inject({ method: 'GET', url, headers: bearer(token) });
      expect(res.body).not.toContain('hash_token');
      expect(res.body).not.toContain(row.hash_token);
    }
  });
});
