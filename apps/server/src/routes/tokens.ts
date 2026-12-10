import { canonicalId, DomainError, SCOPES, z } from '@nbwms/shared';
import type { FastifyInstance } from 'fastify';
import {
  createToken,
  ensureTechnicalUser,
  listTokens,
  revokeToken,
  TOKEN_NAME,
  tokenExpiryOf,
} from '../auth.js';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound, parseOrThrow } from '../errors.js';
import { ok } from './read.js';

// Token management for the interface: the same operations and validation as `nbwms token`.
// Everything needs `wms:admin`; the clear token is returned once, by the creation only.

const ADMIN_SCOPE = 'wms:admin';

const newToken = z.strictObject({
  nome: z.string().trim().regex(TOKEN_NAME, 'Lettere minuscole, cifre e trattini (max 50)'),
  ambiti: z.array(z.enum(SCOPES, 'Ambito non valido')).min(1, 'Indica almeno un ambito'),
  scade_il: z.string().optional(),
});
const tokenParams = z.strictObject({ id: canonicalId });

export function registerTokenRoutes(app: FastifyInstance, { db }: RouteDeps): void {
  app.get('/api/v1/token', async (request) => {
    actorOf(request, ADMIN_SCOPE);
    return ok(await listTokens(db));
  });
  app.post('/api/v1/token', async (request) => {
    actorOf(request, ADMIN_SCOPE);
    const body = parseOrThrow(newToken, request.body);
    const scadeIl = expiryOf(body.scade_il);
    const idUtenteTecnico = await ensureTechnicalUser(db, body.nome);
    return ok(
      await createToken(db, {
        nome: body.nome,
        ambiti: body.ambiti,
        tipo: 'integrazione',
        idUtenteTecnico,
        ...(scadeIl === undefined ? {} : { scadeIl }),
      }),
    );
  });
  app.post('/api/v1/token/:id/revoca', async (request) => {
    actorOf(request, ADMIN_SCOPE);
    const { id } = parseOrThrow(tokenParams, request.params);
    if (!(await revokeToken(db, id))) throw notFound('Token inesistente o già revocato.');
    return ok({ id });
  });
}

function expiryOf(date: string | undefined): string | undefined {
  if (date === undefined) return undefined;
  const expiry = tokenExpiryOf(date);
  if (expiry.ok) return expiry.scadeIl;
  const message =
    expiry.motivo === 'formato'
      ? 'Usa una data valida nel formato AAAA-MM-GG'
      : 'La data deve essere nel futuro';
  throw new DomainError('ERRORE_VALIDAZIONE', 'Dati non validi: controlla i campi indicati.', {
    fields: { scade_il: message },
  });
}
