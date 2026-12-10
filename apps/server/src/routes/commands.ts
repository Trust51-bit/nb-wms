import {
  AdjustAuthorized,
  assertCanExecute,
  BlockStock,
  type CommandContext,
  type CommandDef,
  CreateLocation,
  executeCommand,
  GenerateLocations,
  ImportLocationsCsv,
  MoveStock,
  ReleaseReservation,
  ReleaseStock,
  Reserve,
  ReverseMovement,
  UpdateLocation,
} from '@nbwms/domain';
import { type Actor, type CommandName, DomainError, type z } from '@nbwms/shared';
import type { FastifyInstance, FastifyRequest } from 'fastify';
import { actorOf, type RouteDeps } from '../context.js';
import { notFound } from '../errors.js';

// Write API: POST /api/v1/comandi/{nome-kebab}. The body is the command input; the
// mandatory Idempotency-Key header makes retries safe (R-36).

export const MAX_IDEMPOTENCY_KEY_LENGTH = 200;
const IDEMPOTENCY_HEADER = 'idempotency-key';

/** A command bound to the engine, with its input schema (for OpenAPI). */
export type BoundCommand = {
  readonly name: string;
  readonly schema: z.ZodType;
  readonly execute: (ctx: CommandContext, input: unknown) => Promise<unknown>;
};

function bind<I, O>(def: CommandDef<I, O>): BoundCommand {
  return {
    name: def.name,
    schema: def.schema,
    execute: (ctx, input) => executeCommand(ctx, def, input),
  };
}

export const COMMANDS: Readonly<Record<string, BoundCommand>> = {
  'move-stock': bind(MoveStock),
  'block-stock': bind(BlockStock),
  'release-stock': bind(ReleaseStock),
  'adjust-authorized': bind(AdjustAuthorized),
  'reverse-movement': bind(ReverseMovement),
  reserve: bind(Reserve),
  'release-reservation': bind(ReleaseReservation),
  'create-location': bind(CreateLocation),
  'update-location': bind(UpdateLocation),
  'generate-locations': bind(GenerateLocations),
  'import-locations-csv': bind(ImportLocationsCsv),
};

/** The Idempotency-Key header (1–200 characters) or ERRORE_VALIDAZIONE. */
export function idempotencyKeyOf(request: FastifyRequest): string | undefined {
  const value = request.headers[IDEMPOTENCY_HEADER];
  if (value === undefined) return undefined;
  if (
    typeof value !== 'string' ||
    value.trim() === '' ||
    value.length > MAX_IDEMPOTENCY_KEY_LENGTH
  ) {
    throw invalidKey();
  }
  return value;
}

export function invalidKey(): DomainError {
  return new DomainError('ERRORE_VALIDAZIONE', 'Header Idempotency-Key mancante o non valido.', {
    fields: {
      'Idempotency-Key': `Obbligatorio, da 1 a ${MAX_IDEMPOTENCY_KEY_LENGTH} caratteri`,
    },
  });
}

/** Command context for an API call; `onCommitted` is only passed when configured. */
export function apiContext(
  deps: RouteDeps,
  actor: Actor,
  idempotencyKey: string,
  ip: string,
): CommandContext {
  return {
    db: deps.db,
    actor,
    origin: actor.kind === 'utente' ? 'ui' : 'api',
    idempotencyKey,
    ip,
    ...(deps.onCommitted === undefined ? {} : { onCommitted: deps.onCommitted }),
  };
}

export function registerCommandRoutes(app: FastifyInstance, deps: RouteDeps): void {
  app.post<{ Params: { nome: string } }>('/api/v1/comandi/:nome', async (request) => {
    const actor = actorOf(request);
    const command = Object.hasOwn(COMMANDS, request.params.nome)
      ? COMMANDS[request.params.nome]
      : undefined;
    if (command === undefined) throw notFound('Comando sconosciuto.');
    // Scope before anything else: a token without it learns nothing about the schema or key rules.
    assertCanExecute(actor, command.name as CommandName);
    const key = idempotencyKeyOf(request);
    if (key === undefined) throw invalidKey();
    const dati = await command.execute(apiContext(deps, actor, key, request.ip), request.body);
    return { ok: true, dati };
  });
}
