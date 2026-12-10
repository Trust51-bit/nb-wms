import { outboxStatus } from '@nbwms/domain';
import type { FastifyInstance } from 'fastify';
import { holdsScope } from '../auth.js';
import { actorOf, type RouteDeps } from '../context.js';
import { ok } from './read.js';

// System status (`wms:read`); the database path is shown only to `wms:admin` holders.

/** Must equal the root package.json version (a test enforces it): it is a constant so the single-file bundle needs no file read. */
export const SERVER_VERSION = '0.1.0';

export type SystemDeps = RouteDeps & { dbPath: string; now: () => Date };

export function registerSystemRoutes(app: FastifyInstance, deps: SystemDeps): void {
  const startedAt = deps.now().toISOString();
  app.get('/api/v1/sistema', async (request) => {
    const actor = actorOf(request, 'wms:read');
    return ok({
      versione: SERVER_VERSION,
      avvio_il: startedAt,
      outbox: await outboxStatus(deps.db),
      database: holdsScope(actor, 'wms:admin') ? { percorso: deps.dbPath } : null,
    });
  });
}
