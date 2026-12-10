import type { DB } from '@nbwms/db';
import { type Actor, DomainError, type Scope } from '@nbwms/shared';
import type { FastifyRequest } from 'fastify';
import type { Kysely } from 'kysely';
import { requireScope } from './auth.js';

declare module 'fastify' {
  interface FastifyRequest {
    /** Set by the authentication hook on every protected route. */
    actor: Actor | null;
  }
}

/** What the route modules need from the application. */
export type RouteDeps = {
  db: Kysely<DB>;
  /** Already guarded: never throws. */
  onCommitted?: () => void;
  /** True when a CRM webhook URL is configured (the dashboard hides CRM alerts otherwise). */
  crmLinked: boolean;
};

/** The authenticated actor, checked for `scope` when given. */
export function actorOf(request: FastifyRequest, scope?: Scope): Actor {
  const actor = request.actor;
  if (actor === null) {
    throw new DomainError(
      'NON_AUTENTICATO',
      'Autenticazione richiesta: token mancante o non valido.',
    );
  }
  if (scope !== undefined) requireScope(actor, scope);
  return actor;
}
