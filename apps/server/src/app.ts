import type { Duplex } from 'node:stream';
import type { DB } from '@nbwms/db';
import { DomainError } from '@nbwms/shared';
import Fastify, { type FastifyBaseLogger, type FastifyInstance, type FastifyReply } from 'fastify';
import type { Kysely } from 'kysely';
import { authenticateRequest } from './auth.js';
import type { ServerConfig } from './config.js';
import type { RouteDeps } from './context.js';
import { errorBody, frameworkBody, handleError } from './errors.js';
import { registerCommandRoutes } from './routes/commands.js';
import { registerDashboardRoutes } from './routes/dashboard.js';
import { registerMasterDataRoutes } from './routes/master-data.js';
import { registerMasterDataReadRoutes } from './routes/master-data-read.js';
import { registerOpenApiRoute } from './routes/openapi.js';
import { registerReadRoutes } from './routes/read.js';
import { registerSessionRoutes } from './routes/session.js';
import { registerSystemRoutes } from './routes/system.js';
import { registerTokenRoutes } from './routes/tokens.js';
import { sessionCookieName } from './sessions.js';
import { registerStaticUi, type UiAssets } from './static-ui.js';

/** The port the server really listens on (it may differ from the configured one, e.g. port 0). */
function listeningPort(app: FastifyInstance, configured: number): number {
  const address = app.server.address();
  return typeof address === 'object' && address !== null ? address.port : configured;
}

/** ImportLocationsCsv carries the whole CSV in the JSON body. */
export const BODY_LIMIT_BYTES = 5 * 1024 * 1024;

/** A request must be complete within this time (slow-connection guard, M-11). */
export const REQUEST_TIMEOUT_MS = 60_000;

export type AppDeps = {
  db: Kysely<DB>;
  config: ServerConfig;
  /** Wakes the outbox worker after a commit; its errors are logged, never returned. */
  onCommitted?: () => void;
  /** Fastify logger: off unless asked (tests), on in `nbwms serve`. */
  logger?: boolean;
  /** Where the logger writes (the CLI uses stderr, keeping stdout for human messages). */
  logStream?: NodeJS.WritableStream;
  /** Throws when the database file was deleted or replaced: every request is then refused. */
  assertDatabaseIntact?: () => void;
  /** Clock for sessions and the login lockout; tests inject a fake one. */
  now?: () => Date;
  /** Built web interface to serve from the same origin (the demo command). */
  uiAssets?: UiAssets;
};

/** Headers that must never reach the log. */
const REDACTED = ['req.headers.authorization', 'req.headers["idempotency-key"]'];

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({
    bodyLimit: BODY_LIMIT_BYTES,
    requestTimeout: REQUEST_TIMEOUT_MS,
    logger:
      deps.logger === true
        ? {
            level: 'info',
            redact: REDACTED,
            ...(deps.logStream === undefined ? {} : { stream: deps.logStream }),
          }
        : false,
    clientErrorHandler: replyToClientError,
    // Bad URL encoding and the like are raised before any route: keep the envelope.
    frameworkErrors: (_error, _request, reply: FastifyReply) =>
      reply.status(400).send(frameworkBody(400)),
  });
  // JSON only: text/plain would otherwise be parsed as a string and fail as "invalid data".
  app.removeContentTypeParser('text/plain');
  const allowedMethods = trackRoutes(app);
  app.decorateRequest('actor', null);
  app.setErrorHandler(handleError);
  app.setNotFoundHandler((request, reply) => {
    const allow = allowedMethods(request.url);
    if (allow.length > 0) {
      return reply.status(405).header('Allow', allow.join(', ')).send(frameworkBody(405));
    }
    return reply
      .status(404)
      .send(errorBody(new DomainError('NON_TROVATO', 'Risorsa non trovata.')));
  });
  const assertDatabaseIntact = deps.assertDatabaseIntact;
  if (assertDatabaseIntact !== undefined)
    app.addHook('onRequest', async () => assertDatabaseIntact());
  app.addHook('onRequest', originGuard(deps.config));
  registerOpenApiRoute(app);
  const now = deps.now ?? (() => new Date());
  const routeDeps = routeDepsOf(deps, app.log);
  const cookieName = () => sessionCookieName(listeningPort(app, deps.config.port));
  registerSessionRoutes(app, { db: deps.db, now, cookieName });
  app.register(async (api) => {
    api.addHook('onRequest', async (request) => {
      request.actor = await authenticateRequest(deps.db, request.headers, cookieName(), now());
    });
    registerReadRoutes(api, routeDeps);
    registerCommandRoutes(api, routeDeps);
    registerMasterDataRoutes(api, routeDeps);
    registerMasterDataReadRoutes(api, routeDeps);
    registerDashboardRoutes(api, routeDeps);
    registerSystemRoutes(api, { ...routeDeps, dbPath: deps.config.dbPath, now });
    registerTokenRoutes(api, routeDeps);
  });
  if (deps.uiAssets !== undefined) registerStaticUi(app, deps.uiAssets);
  return app;
}

const LOOPBACK_HOST = /^(?:127\.\d{1,3}\.\d{1,3}\.\d{1,3}|localhost|\[::1\])(?::\d{1,5})?$/i;
const LOOPBACK_BINDS = new Set(['127.0.0.1', 'localhost', '::1']);

/**
 * CONTEXT §5.6: a browser Origin must be allowed, or equal `http://<Host>` when that Host is
 * loopback (the same-origin UI); no Origin (server to server) passes. While the server is
 * bound to loopback, a non-loopback Host is refused outright (DNS-rebinding guard).
 */
function originGuard(config: Pick<ServerConfig, 'allowedOrigins' | 'host'>) {
  const allowed = new Set(config.allowedOrigins);
  const loopbackBound = LOOPBACK_BINDS.has(config.host.toLowerCase());
  return async (request: {
    headers: { origin?: string | undefined; host?: string | undefined };
  }) => {
    const { origin, host } = request.headers;
    const loopbackHost = host !== undefined && LOOPBACK_HOST.test(host);
    if (loopbackBound && !loopbackHost) {
      throw new DomainError('NON_AUTORIZZATO', 'Richiesta da un indirizzo non ammesso.');
    }
    if (origin === undefined || allowed.has(origin)) return;
    if (loopbackHost && origin === `http://${host}`) return;
    throw new DomainError('NON_AUTORIZZATO', 'Origine della richiesta non ammessa.');
  };
}

function routeDepsOf(deps: AppDeps, log: FastifyBaseLogger): RouteDeps {
  const hook = deps.onCommitted;
  const crmLinked = deps.config.crm.webhookUrl !== undefined;
  if (hook === undefined) return { db: deps.db, crmLinked };
  const onCommitted = () => {
    try {
      hook();
    } catch (error) {
      log.error({ err: error }, 'onCommitted hook failed');
    }
  };
  return { db: deps.db, onCommitted, crmLinked };
}

type RouteMatcher = (url: string) => string[];

/** Remembers every registered route so a wrong method on a known path can answer 405. */
function trackRoutes(app: FastifyInstance): RouteMatcher {
  const routes: { pattern: RegExp; methods: Set<string> }[] = [];
  app.addHook('onRoute', (route) => {
    const source = route.url
      .split(/(:[A-Za-z_]+)/)
      .map((part) => (part.startsWith(':') ? '[^/]+' : part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    const pattern = new RegExp(`^${source}/?$`);
    const methods = [route.method].flat().map(String);
    const known = routes.find((r) => r.pattern.source === pattern.source);
    if (known === undefined) routes.push({ pattern, methods: new Set(methods) });
    else for (const method of methods) known.methods.add(method);
  });
  return (url) => {
    const path = url.split('?')[0] ?? '';
    const allowed = new Set<string>();
    for (const route of routes) {
      if (route.pattern.test(path)) for (const method of route.methods) allowed.add(method);
    }
    allowed.delete('HEAD');
    if (allowed.has('GET')) allowed.add('HEAD');
    return [...allowed].sort();
  };
}

const CLIENT_ERROR_STATUS: Readonly<Record<string, number>> = {
  HPE_HEADER_OVERFLOW: 431,
  ERR_HTTP_REQUEST_TIMEOUT: 408,
};
const STATUS_TEXT: Readonly<Record<number, string>> = {
  400: 'Bad Request',
  408: 'Request Timeout',
  431: 'Request Header Fields Too Large',
};

/** Malformed HTTP never reaches Fastify: answer it with the usual error envelope. */
function replyToClientError(error: Error & { code?: string }, socket: Duplex): void {
  if (!socket.writable) {
    socket.destroy(error);
    return;
  }
  const status = CLIENT_ERROR_STATUS[error.code ?? ''] ?? 400;
  const body = JSON.stringify(frameworkBody(status));
  socket.end(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Bad Request'}\r\n` +
      'Content-Type: application/json; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      'Connection: close\r\n\r\n' +
      body,
  );
}
