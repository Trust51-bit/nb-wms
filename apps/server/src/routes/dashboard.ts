import { dashboardOf, listAnomalies, listUnits } from '@nbwms/domain';
import { canonicalId, STOCK_STATES, z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { parseOrThrow } from '../errors.js';
import { uiPage } from './paging.js';
import { ok } from './read.js';

// Home-screen numbers, the anomaly list and the serial units list; all need `wms:read`.

const READ_SCOPE = 'wms:read';

export const anomaliesQuery = z.strictObject({
  stato: z.enum(['aperta', 'chiusa']).optional(),
  tipo: z.string().trim().min(1).max(50).optional(),
  ...uiPage,
});

export const unitsQuery = z.strictObject({
  id_articolo: canonicalId,
  id_ubicazione: canonicalId.optional(),
  stato: z.enum(STOCK_STATES).optional(),
  ...uiPage,
});

export function registerDashboardRoutes(app: FastifyInstance, { db, crmLinked }: RouteDeps): void {
  app.get('/api/v1/cruscotto', async (request) => {
    actorOf(request, READ_SCOPE);
    return ok({ ...(await dashboardOf(db)), crm_collegato: crmLinked });
  });
  app.get('/api/v1/anomalie', async (request) => {
    actorOf(request, READ_SCOPE);
    const { dopo, ...filters } = parseOrThrow(anomaliesQuery, request.query);
    return ok(await listAnomalies(db, { ...filters, dopoId: dopo }));
  });
  app.get('/api/v1/unita', async (request) => {
    actorOf(request, READ_SCOPE);
    const { dopo, id_articolo, id_ubicazione, ...rest } = parseOrThrow(unitsQuery, request.query);
    return ok(
      await listUnits(db, {
        ...rest,
        idArticolo: id_articolo,
        idUbicazione: id_ubicazione,
        dopoId: dopo,
      }),
    );
  });
}
