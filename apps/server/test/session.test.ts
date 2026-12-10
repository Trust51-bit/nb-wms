import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/passwords.js';
import { purgeExpiredSessions } from '../src/sessions.js';
import { bearer, createTestContext, type TestContext, tokenWith } from './helpers.js';

const PASSWORD = 'password-di-prova';
const T0 = new Date('2026-12-10T08:00:00.000Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const INVALID_MESSAGE = 'Utente o password non validi.';

let ctx: TestContext;
let clock: Date;
let app: ReturnType<typeof buildApp>;

beforeEach(async () => {
  ctx = await createTestContext();
  clock = T0;
  app = buildApp({ db: ctx.db, config: ctx.config, now: () => clock });
  await app.ready();
});

afterEach(async () => {
  await app.close();
  await ctx.close();
});

const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};

async function addUser(email: string, role: string, attivo = 1): Promise<number> {
  const ruolo = await ctx.db
    .selectFrom('RUOLO')
    .select('id_ruolo')
    .where('codice', '=', role)
    .executeTakeFirstOrThrow();
  const row = await ctx.db
    .insertInto('UTENTE')
    .values({
      nome: 'Prova',
      cognome: role,
      email,
      password_hash: await hashPassword(PASSWORD),
      id_ruolo: ruolo.id_ruolo,
      attivo,
    })
    .returning('id_utente')
    .executeTakeFirstOrThrow();
  return row.id_utente;
}

function login(utente: string, password: string, headers: Record<string, string> = {}) {
  return app.inject({
    method: 'POST',
    url: '/api/v1/sessione',
    payload: { utente, password },
    headers,
  });
}

function cookieOf(res: { headers: Record<string, unknown> }): string {
  const header = res.headers['set-cookie'];
  const line = Array.isArray(header) ? String(header[0]) : String(header);
  return line.split(';')[0] ?? '';
}

async function loggedIn(email: string, role: string) {
  await addUser(email, role);
  const res = await login(email, PASSWORD);
  expect(res.statusCode).toBe(200);
  return cookieOf(res);
}

const getSession = (cookie: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: '/api/v1/sessione', headers: { cookie, ...headers } });

const moveStock = (headers: Record<string, string>) =>
  app.inject({
    method: 'POST',
    url: '/api/v1/comandi/move-stock',
    headers: { 'idempotency-key': 'k-1', ...headers },
    payload: {},
  });

describe('login and session', () => {
  it('logs in and reads /sessione with the cookie', async () => {
    await addUser('mario@esempio.it', 'tecnico_magazzino');
    const res = await login('  Mario@Esempio.it ', PASSWORD);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      ok: true,
      dati: { utente: { email: 'mario@esempio.it', ruolo: 'tecnico_magazzino' } },
    });
    const me = await getSession(cookieOf(res));
    expect(me.statusCode).toBe(200);
    expect(me.json().dati.utente.email).toBe('mario@esempio.it');
  });

  it('cookie is HttpOnly SameSite=Strict Path=/', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const res = await login('a@esempio.it', PASSWORD);
    const line = String(res.headers['set-cookie']);
    expect(line).toMatch(new RegExp(`^nbwms_sessione_${ctx.config.port}=[A-Za-z0-9_-]{43};`));
    expect(line).toContain('HttpOnly');
    expect(line).toContain('SameSite=Strict');
    expect(line).toContain('Path=/');
  });

  it('a cookie named for another port is not a session of this server', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const cookie = cookieOf(await login('a@esempio.it', PASSWORD));
    const foreign = cookie.replace(`_${ctx.config.port}=`, `_${ctx.config.port + 1}=`);
    expect((await getSession(foreign)).statusCode).toBe(401);
    expect((await getSession(cookie)).statusCode).toBe(200);
  });

  it('names the cookie after the port the server really listens on', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const listening = buildApp({
      db: ctx.db,
      config: { ...ctx.config, port: 0 },
      now: () => clock,
    });
    try {
      const base = await listening.listen({ host: '127.0.0.1', port: 0 });
      const realPort = new URL(base).port;
      const res = await fetch(`${base}/api/v1/sessione`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ utente: 'a@esempio.it', password: PASSWORD }),
      });
      expect(res.headers.get('set-cookie')).toMatch(new RegExp(`^nbwms_sessione_${realPort}=`));
    } finally {
      await listening.close();
    }
  });

  it('unknown user and wrong password are indistinguishable', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const unknown = await login('nessuno@esempio.it', PASSWORD);
    const wrong = await login('a@esempio.it', 'sbagliata');
    expect(unknown.statusCode).toBe(401);
    expect(wrong.statusCode).toBe(401);
    expect(unknown.json()).toEqual(wrong.json());
    expect(wrong.json().errore.messaggio).toBe(INVALID_MESSAGE);
  });

  it('locks after 5 failures', async () => {
    const id = await addUser('a@esempio.it', 'consultazione');
    for (let i = 0; i < 5; i += 1) {
      expect((await login('a@esempio.it', 'sbagliata')).statusCode).toBe(401);
    }
    const locked = await login('a@esempio.it', PASSWORD);
    expect(locked.statusCode).toBe(429);
    expect(locked.json()).toMatchObject({
      errore: {
        codice: 'TROPPI_TENTATIVI',
        messaggio: 'Troppi tentativi, riprova tra 30 secondi.',
      },
    });
    advance(31_000);
    expect((await login('a@esempio.it', PASSWORD)).statusCode).toBe(200);
    const row = await ctx.db
      .selectFrom('UTENTE')
      .select(['tentativi_falliti', 'bloccato_fino'])
      .where('id_utente', '=', id)
      .executeTakeFirstOrThrow();
    expect(row).toEqual({ tentativi_falliti: 0, bloccato_fino: null });
  });

  it('10 parallel wrong attempts cannot get around the lockout', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const attempts = await Promise.all(
      Array.from({ length: 10 }, () => login('a@esempio.it', 'sbagliata')),
    );
    expect(attempts.filter((res) => res.statusCode === 401)).toHaveLength(5);
    expect(attempts.filter((res) => res.statusCode === 429)).toHaveLength(5);
    expect((await login('a@esempio.it', PASSWORD)).statusCode).toBe(429);
  });

  it('login cookie has no Max-Age or Expires, so the server owns the sliding expiry', async () => {
    await addUser('a@esempio.it', 'consultazione');
    const line = String((await login('a@esempio.it', PASSWORD)).headers['set-cookie']);
    expect(line).not.toMatch(/max-age|expires/i);
  });

  it('logout revokes', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    const out = await app.inject({
      method: 'DELETE',
      url: '/api/v1/sessione',
      headers: { cookie },
    });
    expect(out.statusCode).toBe(200);
    expect(String(out.headers['set-cookie'])).toContain('Max-Age=0');
    expect((await getSession(cookie)).statusCode).toBe(401);
  });

  it('expired session is 401', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    advance(8 * HOUR + MINUTE);
    expect((await getSession(cookie)).statusCode).toBe(401);
  });

  it('sliding expiry keeps an active session alive', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    for (let i = 0; i < 3; i += 1) {
      advance(5 * HOUR);
      expect((await getSession(cookie)).statusCode).toBe(200);
    }
  });

  it('inactive user cannot log in', async () => {
    await addUser('off@esempio.it', 'consultazione', 0);
    const res = await login('off@esempio.it', PASSWORD);
    expect(res.statusCode).toBe(401);
    expect(res.json().errore.messaggio).toBe(INVALID_MESSAGE);
  });

  it('demo-domain user is refused without the demo marker and accepted with it', async () => {
    await addUser('admin@demo.nbwms', 'amministratore');
    const refused = await login('admin@demo.nbwms', PASSWORD);
    expect(refused.statusCode).toBe(401);
    expect(refused.json().errore.messaggio).toBe(INVALID_MESSAGE);
    await ctx.db
      .insertInto('IMPOSTAZIONE')
      .values({ chiave: 'demo.attivo', valore: '1' })
      .execute();
    expect((await login('admin@demo.nbwms', PASSWORD)).statusCode).toBe(200);
  });

  it('rejects a malformed body', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/v1/sessione',
      payload: { utente: 5 },
    });
    expect(res.statusCode).toBe(400);
  });
});

describe('roles', () => {
  it('consultazione cannot run MoveStock', async () => {
    const cookie = await loggedIn('c@esempio.it', 'consultazione');
    expect((await moveStock({ cookie })).statusCode).toBe(403);
  });

  it('consultazione can read', async () => {
    const cookie = await loggedIn('c@esempio.it', 'consultazione');
    const res = await app.inject({ method: 'GET', url: '/api/v1/giacenze', headers: { cookie } });
    expect(res.statusCode).toBe(200);
  });

  it('tecnico_magazzino can run MoveStock', async () => {
    const cookie = await loggedIn('t@esempio.it', 'tecnico_magazzino');
    const res = await moveStock({ cookie });
    // Authorised: the empty payload fails validation, not permission.
    expect(res.statusCode).toBe(400);
  });

  it('wms:admin routes are for amministratore only', async () => {
    const tech = await loggedIn('t@esempio.it', 'tecnico_magazzino');
    const admin = await loggedIn('ad@esempio.it', 'amministratore');
    const url = '/api/v1/comandi/create-location';
    const body = { codice: 'Z-01', id_sede: ctx.siteId, tipo: 'stoccaggio' };
    const send = (cookie: string) =>
      app.inject({
        method: 'POST',
        url,
        headers: { cookie, 'idempotency-key': `k-${cookie.length}-${cookie.slice(-4)}` },
        payload: body,
      });
    expect((await send(tech)).statusCode).toBe(403);
    expect((await send(admin)).statusCode).not.toBe(403);
  });
});

describe('Origin and tokens', () => {
  it('session cookie with foreign Origin is 403', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    const res = await getSession(cookie, { origin: 'http://evil.example' });
    expect(res.statusCode).toBe(403);
  });

  it('same-host Origin is accepted on 127.0.0.1 and localhost', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    for (const host of ['127.0.0.1:8420', 'localhost:8420']) {
      const res = await getSession(cookie, { host, origin: `http://${host}` });
      expect(res.statusCode).toBe(200);
    }
    const mismatch = await getSession(cookie, {
      host: '127.0.0.1:8420',
      origin: 'http://localhost:8420',
    });
    expect(mismatch.statusCode).toBe(403);
  });

  it('bearer tokens still work unchanged', async () => {
    const { token } = await tokenWith(ctx.db, ['wms:read']);
    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/giacenze',
      headers: bearer(token),
    });
    expect(ok.statusCode).toBe(200);
    const none = await app.inject({ method: 'GET', url: '/api/v1/giacenze' });
    expect(none.statusCode).toBe(401);
    const noScope = await moveStock(bearer(token));
    expect(noScope.statusCode).toBe(403);
  });
});

describe('DNS rebinding guard', () => {
  it('foreign Host with matching Origin is 403', async () => {
    const cookie = await loggedIn('a@esempio.it', 'consultazione');
    const res = await getSession(cookie, {
      host: 'evil.example:8420',
      origin: 'http://evil.example:8420',
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().errore.messaggio).toBe('Richiesta da un indirizzo non ammesso.');
  });

  it('foreign Host without Origin is 403 on a loopback-bound server', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/giacenze',
      headers: { host: 'evil.example' },
    });
    expect(res.statusCode).toBe(403);
  });

  it('loopback Hosts are accepted', async () => {
    for (const host of [
      '127.0.0.1',
      'localhost',
      '127.0.0.1:8420',
      'localhost:8420',
      '[::1]:8420',
    ]) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/openapi.json',
        headers: { host },
      });
      expect(res.statusCode).toBe(200);
    }
  });

  it('a non-loopback bind does not restrict Host', async () => {
    const open = buildApp({ db: ctx.db, config: { ...ctx.config, host: '0.0.0.0' } });
    const res = await open.inject({
      method: 'GET',
      url: '/api/v1/openapi.json',
      headers: { host: 'wms.example.it' },
    });
    expect(res.statusCode).toBe(200);
    await open.close();
  });
});

describe('audit origin', () => {
  const create = (headers: Record<string, string>, codice: string) =>
    app.inject({
      method: 'POST',
      url: '/api/v1/comandi/create-location',
      headers: { ...headers, 'idempotency-key': `o-${codice}` },
      payload: { codice, descrizione: codice, id_sede: ctx.siteId, tipo: 'stoccaggio' },
    });
  const originOf = async () =>
    (
      await ctx.db
        .selectFrom('AUDIT_EVENTO')
        .select('origine')
        .orderBy('id_audit', 'desc')
        .executeTakeFirstOrThrow()
    ).origine;

  it('session actors record ui, tokens record api', async () => {
    const cookie = await loggedIn('ad@esempio.it', 'amministratore');
    expect((await create({ cookie }, 'Z-01')).statusCode).toBe(200);
    expect(await originOf()).toBe('ui');
    const { token } = await tokenWith(ctx.db, ['wms:admin']);
    expect((await create(bearer(token), 'Z-02')).statusCode).toBe(200);
    expect(await originOf()).toBe('api');
  });
});

describe('purgeExpiredSessions', () => {
  it('deletes sessions expired more than a day ago and keeps the rest', async () => {
    const userId = await addUser('a@esempio.it', 'consultazione');
    const rows = [
      ['vecchia', new Date(T0.getTime() - 25 * HOUR)],
      ['di-poco', new Date(T0.getTime() - 23 * HOUR)],
      ['viva', new Date(T0.getTime() + HOUR)],
    ] as const;
    for (const [hash, expiry] of rows) {
      await ctx.db
        .insertInto('SESSIONE')
        .values({
          hash_token: hash,
          id_utente: userId,
          creato_il: T0.toISOString(),
          scade_il: expiry.toISOString(),
        })
        .execute();
    }
    expect(await purgeExpiredSessions(ctx.db, T0)).toBe(1);
    const left = await ctx.db
      .selectFrom('SESSIONE')
      .select('hash_token')
      .orderBy('hash_token')
      .execute();
    expect(left.map((row) => row.hash_token)).toEqual(['di-poco', 'viva']);
  });
});
