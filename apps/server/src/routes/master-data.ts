import { randomUUID } from 'node:crypto';
import { assertCanExecute, executeCommand, UpsertMasterData } from '@nbwms/domain';
import { canonicalId, MASTER_DATA_TYPES, type MasterDataType } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';
import { apiContext, idempotencyKeyOf } from './commands.js';

// CRM master data (design §Precisazioni 5): PUT /api/v1/anagrafiche/{tipo}/{id}, body = dati.
// PUT by id is naturally idempotent, so without an Idempotency-Key header every call gets a
// fresh key and always applies (a body-derived key would replay A in an A→B→A sequence and
// silently leave the record at B). A key sent by the CRM is used as is.

const idParam = canonicalId;

const isMasterDataType = (value: string): value is MasterDataType =>
  (MASTER_DATA_TYPES as readonly string[]).includes(value);

export function registerMasterDataRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.put<{ Params: { tipo: string; id: string } }>(
    '/api/v1/anagrafiche/:tipo/:id',
    async (request) => {
      const actor = actorOf(request);
      assertCanExecute(actor, UpsertMasterData.name);
      const { tipo } = request.params;
      if (!isMasterDataType(tipo)) throw notFound(`Tipo di anagrafica sconosciuto: ${tipo}.`);
      const id = parseOrThrow(idParam, request.params.id);
      const body: unknown = request.body;
      const key = idempotencyKeyOf(request) ?? freshKey(tipo, id);
      const ctx = apiContext(deps, actor, key, request.ip);
      const dati = await executeCommand(ctx, UpsertMasterData, { tipo, id, dati: body });
      return { ok: true, dati };
    },
  );
}

/** `crm:{tipo}:{id}:{uuid}`: unique per call, readable in COMANDO_ESEGUITO. */
export function freshKey(tipo: MasterDataType, id: number): string {
  return `crm:${tipo}:${id}:${randomUUID()}`;
}
