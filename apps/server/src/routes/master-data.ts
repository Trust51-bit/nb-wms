import { createHash } from 'node:crypto';
import { executeCommand, UpsertMasterData } from '@nbwms/domain';
import { MASTER_DATA_TYPES, type MasterDataType, z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';
import { apiContext, idempotencyKeyOf } from './commands.js';

// CRM master data (design §Precisazioni 5): PUT /api/v1/anagrafiche/{tipo}/{id}, body = dati.
// Without an Idempotency-Key the key is derived from type, id and the canonical body, so the
// CRM can resend the same record safely.

const idParam = z.coerce.number().int().positive();

const isMasterDataType = (value: string): value is MasterDataType =>
  (MASTER_DATA_TYPES as readonly string[]).includes(value);

export function registerMasterDataRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.put<{ Params: { tipo: string; id: string } }>(
    '/api/v1/anagrafiche/:tipo/:id',
    async (request) => {
      const actor = actorOf(request);
      const { tipo } = request.params;
      if (!isMasterDataType(tipo)) throw notFound(`Tipo di anagrafica sconosciuto: ${tipo}.`);
      const id = parseOrThrow(idParam, request.params.id);
      const body: unknown = request.body;
      const key = idempotencyKeyOf(request) ?? derivedKey(tipo, id, body);
      const ctx = apiContext(deps, actor, key, request.ip);
      const dati = await executeCommand(ctx, UpsertMasterData, { tipo, id, dati: body });
      return { ok: true, dati };
    },
  );
}

/** `crm:{tipo}:{id}:{sha256 of the canonical JSON body}`. */
export function derivedKey(tipo: MasterDataType, id: number, body: unknown): string {
  const digest = createHash('sha256')
    .update(JSON.stringify(canonical(body)) ?? 'null')
    .digest('hex');
  return `crm:${tipo}:${id}:${digest}`;
}

/** Same value with object keys sorted, so key order does not change the digest. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (typeof value !== 'object' || value === null) return value;
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return Object.fromEntries(keys.map((key) => [key, canonical(record[key])]));
}
