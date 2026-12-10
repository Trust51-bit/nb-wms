import type { DB } from '@nbwms/db';
import { DomainError, z } from '@nbwms/shared';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { type Kysely, sql } from 'kysely';
import { sessionTokenOf } from '../auth.js';
import { parseOrThrow } from '../errors.js';
import { hashPassword, verifyPassword } from '../passwords.js';
import {
  createSession,
  resolveSession,
  revokeSession,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from '../sessions.js';

// Human login: POST creates a cookie session, GET reads it, DELETE ends it. These routes sit
// outside the API auth hook (login needs no credentials) but behind the origin guard.

export const MAX_LOGIN_FAILURES = 5;
export const LOCK_DURATION_MS = 30_000;
/** Demo credentials only work while the database carries this marker (set by the demo seed). */
export const DEMO_EMAIL_SUFFIX = '@demo.nbwms';
export const DEMO_MARKER_KEY = 'demo.attivo';
const MAX_FIELD_LENGTH = 256;
const MAX_PASSWORD_LENGTH = 1024;

const INVALID_CREDENTIALS = 'Utente o password non validi.';
const LOCKED_MESSAGE = `Troppi tentativi, riprova tra ${LOCK_DURATION_MS / 1000} secondi.`;

const loginSchema = z.object({
  utente: z.string().min(1, 'Obbligatorio').max(MAX_FIELD_LENGTH),
  password: z.string().min(1, 'Obbligatoria').max(MAX_PASSWORD_LENGTH),
});

type SessionDeps = { db: Kysely<DB>; now: () => Date };

export type SessionUser = {
  id: number;
  nome: string;
  cognome: string;
  email: string;
  ruolo: string;
};

export function registerSessionRoutes(app: FastifyInstance, deps: SessionDeps): void {
  const { db, now } = deps;

  app.post('/api/v1/sessione', async (request, reply) => {
    const input = parseOrThrow(loginSchema, request.body);
    const user = await authenticateUser(db, input.utente, input.password, now());
    const session = await createSession(db, user.id, now());
    setSessionCookie(request, reply, session.token, SESSION_TTL_MS / 1000);
    return { ok: true, dati: { utente: user } };
  });

  app.get('/api/v1/sessione', async (request) => {
    const token = sessionTokenOf(request.headers.cookie);
    const actor = token === undefined ? null : await resolveSession(db, token, now());
    if (actor === null) throw invalidSession();
    return { ok: true, dati: { utente: await loadUser(db, actor.userId) } };
  });

  app.delete('/api/v1/sessione', async (request, reply) => {
    const token = sessionTokenOf(request.headers.cookie);
    if (token !== undefined) await revokeSession(db, token, now());
    setSessionCookie(request, reply, '', 0);
    return { ok: true, dati: null };
  });
}

function invalidSession(): DomainError {
  return new DomainError('NON_AUTENTICATO', 'Sessione assente o scaduta: accedi di nuovo.');
}

function setSessionCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  value: string,
  maxAgeSeconds: number,
): void {
  const attributes = ['HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${maxAgeSeconds}`];
  if (request.protocol === 'https') attributes.push('Secure');
  reply.header('Set-Cookie', `${SESSION_COOKIE}=${value}; ${attributes.join('; ')}`);
}

async function loadUser(db: Kysely<DB>, userId: number): Promise<SessionUser> {
  const row = await db
    .selectFrom('UTENTE as u')
    .innerJoin('RUOLO as r', 'r.id_ruolo', 'u.id_ruolo')
    .select(['u.id_utente', 'u.nome', 'u.cognome', 'u.email', 'r.codice as ruolo'])
    .where('u.id_utente', '=', userId)
    .executeTakeFirstOrThrow();
  return {
    id: row.id_utente,
    nome: row.nome,
    cognome: row.cognome,
    email: row.email,
    ruolo: row.ruolo,
  };
}

/** A real scrypt hash to verify against when the user is unknown, so timing matches. */
let dummyHash: Promise<string> | undefined;
const dummyPasswordHash = (): Promise<string> => {
  dummyHash ??= hashPassword('nessun-utente');
  return dummyHash;
};

async function authenticateUser(
  db: Kysely<DB>,
  identifier: string,
  password: string,
  now: Date,
): Promise<SessionUser> {
  const email = identifier.trim().toLowerCase();
  const user = await db
    .selectFrom('UTENTE')
    .select(['id_utente', 'password_hash', 'attivo', 'bloccato_fino'])
    .where('email', '=', email)
    .executeTakeFirst();
  const usable = user !== undefined && user.attivo === 1 && (await isAllowedHere(db, email));
  if (!usable) {
    await verifyPassword(password, await dummyPasswordHash());
    throw new DomainError('NON_AUTENTICATO', INVALID_CREDENTIALS);
  }
  if (user.bloccato_fino !== null && Date.parse(user.bloccato_fino) > now.getTime()) {
    throw new DomainError('TROPPI_TENTATIVI', LOCKED_MESSAGE);
  }
  if (!(await verifyPassword(password, user.password_hash))) {
    await recordFailure(db, user.id_utente, now);
    throw new DomainError('NON_AUTENTICATO', INVALID_CREDENTIALS);
  }
  await db
    .updateTable('UTENTE')
    .set({ tentativi_falliti: 0, bloccato_fino: null })
    .where('id_utente', '=', user.id_utente)
    .execute();
  return loadUser(db, user.id_utente);
}

/** Demo-domain users may log in only on a database marked as demo. */
async function isAllowedHere(db: Kysely<DB>, email: string): Promise<boolean> {
  if (!email.endsWith(DEMO_EMAIL_SUFFIX)) return true;
  const marker = await db
    .selectFrom('IMPOSTAZIONE')
    .select('valore')
    .where('chiave', '=', DEMO_MARKER_KEY)
    .executeTakeFirst();
  return marker?.valore === '1';
}

/** Atomic: the fifth consecutive failure locks the user and resets the counter. */
async function recordFailure(db: Kysely<DB>, userId: number, now: Date): Promise<void> {
  const lockedUntil = new Date(now.getTime() + LOCK_DURATION_MS).toISOString();
  const reachesLimit = sql`tentativi_falliti + 1 >= ${MAX_LOGIN_FAILURES}`;
  await db
    .updateTable('UTENTE')
    .set({
      tentativi_falliti: sql`CASE WHEN ${reachesLimit} THEN 0 ELSE tentativi_falliti + 1 END`,
      bloccato_fino: sql`CASE WHEN ${reachesLimit} THEN ${lockedUntil} ELSE bloccato_fino END`,
    })
    .where('id_utente', '=', userId)
    .execute();
}
