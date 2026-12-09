import type { DB } from '@nbwms/db';
import { DomainError } from '@nbwms/shared';
import Fastify, { type FastifyBaseLogger, type FastifyInstance } from 'fastify';
import type { Kysely } from 'kysely';
import { authenticate } from './auth.js';
import type { ServerConfig } from './config.js';
import type { RouteDeps } from './context.js';
import { errorBody, handleError, notFound } from './errors.js';
import { registerCommandRoutes } from './routes/commands.js';
import { registerMasterDataRoutes } from './routes/master-data.js';
import { registerOpenApiRoute } from './routes/openapi.js';
import { registerReadRoutes } from './routes/read.js';

/** ImportLocationsCsv carries the whole CSV in the JSON body. */
export const BODY_LIMIT_BYTES = 5 * 1024 * 1024;

export type AppDeps = {
  db: Kysely<DB>;
  config: ServerConfig;
  /** Wakes the outbox worker after a commit; its errors are logged, never returned. */
  onCommitted?: () => void;
  /** Fastify logger: off unless asked (tests), on in `nbwms serve`. */
  logger?: boolean;
};

/** Headers that must never reach the log. */
const REDACTED = ['req.headers.authorization', 'req.headers["idempotency-key"]'];

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    logger: deps.logger === true ? { level: 'info', redact: REDACTED } : false,
  });
  app.decorateRequest('actor', null);
  app.setErrorHandler(handleError);
  app.setNotFoundHandler((_request, reply) =>
    reply.status(404).send(errorBody(notFound('Risorsa non trovata.'))),
  );
  app.addHook('onRequest', originGuard(deps.config.allowedOrigins));
  registerOpenApiRoute(app);
  const routeDeps = routeDepsOf(deps, app.log);
  app.register(async (api) => {
    api.addHook('onRequest', async (request) => {
      request.actor = await authenticate(deps.db, request.headers.authorization);
    });
    registerReadRoutes(api, routeDeps);
    registerCommandRoutes(api, routeDeps);
    registerMasterDataRoutes(api, routeDeps);
  });
  return app;
}

/** CONTEXT §5.6: a browser Origin must be allowed; no Origin (server to server) passes. */
function originGuard(allowedOrigins: readonly string[]) {
  const allowed = new Set(allowedOrigins);
  return async (request: { headers: { origin?: string | undefined } }) => {
    const origin = request.headers.origin;
    if (origin === undefined || allowed.has(origin)) return;
    throw new DomainError('NON_AUTORIZZATO', 'Origine della richiesta non ammessa.');
  };
}

function routeDepsOf(deps: AppDeps, log: FastifyBaseLogger): RouteDeps {
  const hook = deps.onCommitted;
  if (hook === undefined) return { db: deps.db };
  const onCommitted = () => {
    try {
      hook();
    } catch (error) {
      log.error({ err: error }, 'onCommitted hook failed');
    }
  };
  return { db: deps.db, onCommitted };
}
