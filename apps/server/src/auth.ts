import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { type DB, SYSTEM_USER_EMAIL } from '@nbwms/db';
import { type Actor, DomainError, roleHoldsScope, SCOPES, type Scope } from '@nbwms/shared';
import type { Kysely } from 'kysely';
import { resolveSession } from './sessions.js';

// Integration tokens (design §Obiettivi 7, CONTEXT §5.6): `nbw_` + 32 random bytes in
// base64url, stored only as their SHA-256 hex digest. The clear token is returned once.

export const TOKEN_PREFIX = 'nbw_';
const TOKEN_BYTES = 32;
const TECHNICAL_ROLE = 'consultazione';
const TECHNICAL_EMAIL_DOMAIN = 'nbwms.local';
const TECHNICAL_PREFIX = 'integrazione';
/** An argon2/scrypt hash never equals '!': technical users cannot log in. */
const UNUSABLE_PASSWORD = '!';
const BEARER = /^Bearer ([A-Za-z0-9_-]+)$/;

export type TokenType = 'integrazione' | 'agente_mcp' | 'dispositivo';

export type NewToken = {
  nome: string;
  tipo: TokenType;
  ambiti: readonly Scope[];
  idUtenteTecnico: number;
  /** ISO-8601 instant after which the token stops working. */
  scadeIl?: string;
};

export type TokenSummary = {
  id_token: number;
  nome: string;
  tipo: string;
  ambiti: Scope[];
  id_utente_tecnico: number;
  scade_il: string | null;
  revocato_il: string | null;
  creato_il: string;
};

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Creates a token and returns its clear value: the only time it is ever visible. */
export async function createToken(
  db: Kysely<DB>,
  input: NewToken,
): Promise<{ id: number; token: string }> {
  const ambiti = checkScopes(input.ambiti);
  const token = `${TOKEN_PREFIX}${randomBytes(TOKEN_BYTES).toString('base64url')}`;
  const creatoDa = await systemUserId(db);
  const row = await db
    .insertInto('TOKEN_ACCESSO')
    .values({
      nome: input.nome,
      tipo: input.tipo,
      hash_token: hashOf(token),
      ambiti: JSON.stringify(ambiti),
      id_utente_tecnico: input.idUtenteTecnico,
      scade_il: input.scadeIl ?? null,
      creato_da: creatoDa,
    })
    .returning('id_token')
    .executeTakeFirstOrThrow();
  return { id: row.id_token, token };
}

/** Marks the token revoked; false when it does not exist or was already revoked. */
export async function revokeToken(db: Kysely<DB>, id: number, now = new Date()): Promise<boolean> {
  const result = await db
    .updateTable('TOKEN_ACCESSO')
    .set({ revocato_il: now.toISOString() })
    .where('id_token', '=', id)
    .where('revocato_il', 'is', null)
    .executeTakeFirst();
  return result.numUpdatedRows > 0n;
}

/** All tokens without their hash. */
export async function listTokens(db: Kysely<DB>): Promise<TokenSummary[]> {
  const rows = await db
    .selectFrom('TOKEN_ACCESSO')
    .select([
      'id_token',
      'nome',
      'tipo',
      'ambiti',
      'id_utente_tecnico',
      'scade_il',
      'revocato_il',
      'creato_il',
    ])
    .orderBy('id_token')
    .execute();
  return rows.map((row) => ({ ...row, ambiti: parseScopes(row.ambiti) }));
}

/** Resolves `Authorization: Bearer <token>` to an integration actor or throws NON_AUTENTICATO. */
export async function authenticate(
  db: Kysely<DB>,
  header: string | undefined,
  now = new Date(),
): Promise<Actor> {
  const token = header === undefined ? undefined : BEARER.exec(header)?.[1];
  if (token === undefined) throw unauthenticated();
  const hash = hashOf(token);
  const row = await db
    .selectFrom('TOKEN_ACCESSO as t')
    .innerJoin('UTENTE as u', 'u.id_utente', 't.id_utente_tecnico')
    .select(['t.id_token', 't.hash_token', 't.ambiti', 't.id_utente_tecnico', 't.scade_il'])
    .select(['t.revocato_il', 'u.attivo'])
    .where('t.hash_token', '=', hash)
    .executeTakeFirst();
  if (row === undefined || !sameHash(row.hash_token, hash)) throw unauthenticated();
  if (row.revocato_il !== null || row.attivo !== 1 || isExpired(row.scade_il, now)) {
    throw unauthenticated();
  }
  return {
    kind: 'integrazione',
    userId: row.id_utente_tecnico,
    tokenId: row.id_token,
    scopes: parseScopes(row.ambiti),
  };
}

/** Returns the technical user `integrazione-<nome>`, creating it when missing. */
export async function ensureTechnicalUser(db: Kysely<DB>, nome: string): Promise<number> {
  const email = `${TECHNICAL_PREFIX}-${nome}@${TECHNICAL_EMAIL_DOMAIN}`;
  const existing = await db
    .selectFrom('UTENTE')
    .select('id_utente')
    .where('email', '=', email)
    .executeTakeFirst();
  if (existing !== undefined) return existing.id_utente;
  const role = await db
    .selectFrom('RUOLO')
    .select('id_ruolo')
    .where('codice', '=', TECHNICAL_ROLE)
    .executeTakeFirstOrThrow();
  const row = await db
    .insertInto('UTENTE')
    .values({
      nome: `${TECHNICAL_PREFIX}-${nome}`,
      cognome: 'Integrazione',
      email,
      password_hash: UNUSABLE_PASSWORD,
      id_ruolo: role.id_ruolo,
    })
    .returning('id_utente')
    .executeTakeFirstOrThrow();
  return row.id_utente;
}

export async function systemUserId(db: Kysely<DB>): Promise<number> {
  const row = await db
    .selectFrom('UTENTE')
    .select('id_utente')
    .where('email', '=', SYSTEM_USER_EMAIL)
    .executeTakeFirstOrThrow();
  return row.id_utente;
}

/**
 * Throws NON_AUTORIZZATO unless the actor holds the scope. Integration tokens are checked
 * against their scopes; users by role (`roleHoldsScope`); the system actor always passes.
 */
export function requireScope(actor: Actor, scope: Scope): void {
  if (holdsScope(actor, scope)) return;
  const subject = actor.kind === 'integrazione' ? 'Il token non ha' : 'Il tuo ruolo non ha';
  throw new DomainError('NON_AUTORIZZATO', `${subject} i permessi per questa operazione.`, {
    details: { ambito: scope },
  });
}

/** The non-throwing form of `requireScope`. */
export function holdsScope(actor: Actor, scope: Scope): boolean {
  if (actor.kind === 'sistema') return true;
  if (actor.kind === 'integrazione') return actor.scopes?.includes(scope) === true;
  return actor.kind === 'utente' && roleHoldsScope(actor.role, scope);
}

/** Token names are lowercase words, so they read well in `integrazione-<nome>`. */
export const TOKEN_NAME = /^[a-z0-9][a-z0-9-]{0,49}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/**
 * `AAAA-MM-GG` → last millisecond of that day (UTC), so the token works through that day.
 * `formato` for a malformed or impossible date, `passata` when the day is already over.
 */
export function tokenExpiryOf(
  date: string,
  now = new Date(),
): { ok: true; scadeIl: string } | { ok: false; motivo: 'formato' | 'passata' } {
  const instant = new Date(`${date}T23:59:59.999Z`);
  if (
    !ISO_DATE.test(date) ||
    Number.isNaN(instant.getTime()) ||
    !instant.toISOString().startsWith(date)
  ) {
    return { ok: false, motivo: 'formato' };
  }
  if (instant.getTime() <= now.getTime()) return { ok: false, motivo: 'passata' };
  return { ok: true, scadeIl: instant.toISOString() };
}

/** Request headers that can carry credentials. */
export type CredentialHeaders = {
  authorization?: string | undefined;
  cookie?: string | undefined;
};

/** Bearer token first, otherwise the session cookie, otherwise NON_AUTENTICATO. */
export async function authenticateRequest(
  db: Kysely<DB>,
  headers: CredentialHeaders,
  cookieName: string,
  now = new Date(),
): Promise<Actor> {
  if (headers.authorization !== undefined) return authenticate(db, headers.authorization, now);
  const token = sessionTokenOf(headers.cookie, cookieName);
  if (token !== undefined) {
    const actor = await resolveSession(db, token, now);
    if (actor !== null) return actor;
  }
  throw unauthenticated();
}

/** The value of the cookie called `cookieName` in a Cookie header, if present. */
export function sessionTokenOf(
  cookieHeader: string | undefined,
  cookieName: string,
): string | undefined {
  if (cookieHeader === undefined) return undefined;
  for (const part of cookieHeader.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === cookieName) return rest.join('=') || undefined;
  }
  return undefined;
}

export function isScope(value: string): value is Scope {
  return (SCOPES as readonly string[]).includes(value);
}

function checkScopes(ambiti: readonly string[]): Scope[] {
  const unknown = ambiti.filter((scope) => !isScope(scope));
  if (ambiti.length === 0 || unknown.length > 0) {
    throw new DomainError('ERRORE_VALIDAZIONE', 'Ambiti del token non validi.', {
      fields: { ambiti: `Ambiti ammessi: ${SCOPES.join(', ')}` },
    });
  }
  return [...new Set(ambiti as Scope[])];
}

/** Unknown scopes stored in the database are ignored rather than trusted. */
function parseScopes(json: string): Scope[] {
  try {
    const value: unknown = JSON.parse(json);
    if (!Array.isArray(value)) return [];
    return value.filter((scope): scope is Scope => typeof scope === 'string' && isScope(scope));
  } catch {
    return [];
  }
}

function sameHash(stored: string, computed: string): boolean {
  const a = Buffer.from(stored, 'hex');
  const b = Buffer.from(computed, 'hex');
  return a.length === b.length && timingSafeEqual(a, b);
}

function isExpired(scadeIl: string | null, now: Date): boolean {
  if (scadeIl === null) return false;
  const expiry = Date.parse(scadeIl);
  return Number.isNaN(expiry) || expiry <= now.getTime();
}

function unauthenticated(): DomainError {
  return new DomainError(
    'NON_AUTENTICATO',
    'Autenticazione richiesta: token mancante o non valido.',
  );
}
