import { createHash, randomBytes } from 'node:crypto';
import type { DB } from '@nbwms/db';
import { type Actor, ROLES, type Role } from '@nbwms/shared';
import type { Kysely } from 'kysely';

// Browser sessions: 32 random bytes in base64url as the cookie value, stored only as a
// SHA-256 hex digest. Lifetime 8 h, sliding: renewed on use, at most once per minute.

const SESSION_COOKIE_BASE = 'nbwms_sessione';

/**
 * Cookies ignore ports, so two copies on different ports of 127.0.0.1 would overwrite each
 * other's session: the name carries the port the server really listens on.
 */
export const sessionCookieName = (port: number): string => `${SESSION_COOKIE_BASE}_${port}`;
export const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const RENEW_AFTER_MS = 60 * 1000;
const TOKEN_BYTES = 32;

const hashOf = (token: string): string => createHash('sha256').update(token).digest('hex');
const isRole = (value: string): value is Role => (ROLES as readonly string[]).includes(value);

export async function createSession(
  db: Kysely<DB>,
  userId: number,
  now = new Date(),
): Promise<{ token: string; scadeIl: string }> {
  const token = randomBytes(TOKEN_BYTES).toString('base64url');
  const scadeIl = new Date(now.getTime() + SESSION_TTL_MS).toISOString();
  await db
    .insertInto('SESSIONE')
    .values({
      hash_token: hashOf(token),
      id_utente: userId,
      creato_il: now.toISOString(),
      scade_il: scadeIl,
    })
    .execute();
  return { token, scadeIl };
}

/** The user behind a live session, sliding its expiry; null when unknown, revoked or expired. */
export async function resolveSession(
  db: Kysely<DB>,
  token: string,
  now = new Date(),
): Promise<Actor | null> {
  const row = await db
    .selectFrom('SESSIONE as s')
    .innerJoin('UTENTE as u', 'u.id_utente', 's.id_utente')
    .innerJoin('RUOLO as r', 'r.id_ruolo', 'u.id_ruolo')
    .select(['s.id_sessione', 's.scade_il', 's.revocato_il', 'u.id_utente', 'u.attivo'])
    .select('r.codice as ruolo')
    .where('s.hash_token', '=', hashOf(token))
    .executeTakeFirst();
  if (row === undefined || row.revocato_il !== null || row.attivo !== 1) return null;
  const expiry = Date.parse(row.scade_il);
  if (Number.isNaN(expiry) || expiry <= now.getTime() || !isRole(row.ruolo)) return null;
  const renewed = now.getTime() + SESSION_TTL_MS;
  if (renewed - expiry >= RENEW_AFTER_MS) {
    await db
      .updateTable('SESSIONE')
      .set({ scade_il: new Date(renewed).toISOString() })
      .where('id_sessione', '=', row.id_sessione)
      .execute();
  }
  return { kind: 'utente', userId: row.id_utente, role: row.ruolo };
}

export async function revokeSession(
  db: Kysely<DB>,
  token: string,
  now = new Date(),
): Promise<void> {
  await db
    .updateTable('SESSIONE')
    .set({ revocato_il: now.toISOString() })
    .where('hash_token', '=', hashOf(token))
    .where('revocato_il', 'is', null)
    .execute();
}

/** Expired sessions are kept this long (diagnostics) before the nightly purge removes them. */
export const EXPIRED_SESSION_RETENTION_MS = 24 * 60 * 60 * 1000;

/** Deletes the sessions that expired more than a day ago; returns how many rows went. */
export async function purgeExpiredSessions(db: Kysely<DB>, now = new Date()): Promise<number> {
  const cutoff = new Date(now.getTime() - EXPIRED_SESSION_RETENTION_MS).toISOString();
  const result = await db.deleteFrom('SESSIONE').where('scade_il', '<', cutoff).executeTakeFirst();
  return Number(result.numDeletedRows);
}
