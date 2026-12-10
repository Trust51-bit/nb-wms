import { isBusyError } from '@nbwms/db';
import type { ApiError, ErrorCode, z } from '@nbwms/shared';
import { DomainError } from '@nbwms/shared';
import type { FastifyError, FastifyReply, FastifyRequest } from 'fastify';
import { DatabaseLostError } from './db-watch.js';

// One error envelope for every failure (design §"Forma di un comando"):
// { ok: false, errore: { codice, messaggio, campi? } }. Unexpected errors become a generic
// 500 whose details go only to the log.

const HTTP_BAD_REQUEST = 400;
const HTTP_UNPROCESSABLE = 422;
const HTTP_INTERNAL = 500;
const HTTP_UNAVAILABLE = 503;

const STATUS_BY_CODE: Partial<Record<ErrorCode, number>> = {
  ERRORE_VALIDAZIONE: HTTP_BAD_REQUEST,
  NON_AUTENTICATO: 401,
  TROPPI_TENTATIVI: 429,
  NON_AUTORIZZATO: 403,
  NON_TROVATO: 404,
  RIFERIMENTO_MANCANTE: 409,
  CHIAVE_IDEMPOTENZA_RIUSATA: 409,
  CONFLITTO_VERSIONE: 409,
  DATABASE_OCCUPATO: HTTP_UNAVAILABLE,
};

const INTERNAL_MESSAGE = 'Errore interno del server. Riprova più tardi.';
const BAD_REQUEST_MESSAGE = 'Richiesta non valida.';
const BUSY_MESSAGE = 'Database occupato, riprova tra qualche istante.';

/** Italian message of the framework-level 4xx answers that never reach a route. */
const FRAMEWORK_MESSAGES: Readonly<Record<number, string>> = {
  405: 'Metodo non ammesso per questa risorsa.',
  408: 'Richiesta troppo lenta: connessione chiusa.',
  413: 'Corpo della richiesta troppo grande (massimo 5 MB).',
  415: 'Tipo di contenuto non supportato: usa application/json.',
  431: 'Intestazioni della richiesta troppo grandi.',
};

export function frameworkMessage(status: number): string {
  return FRAMEWORK_MESSAGES[status] ?? BAD_REQUEST_MESSAGE;
}

/** Envelope body for a framework-level 4xx (bad URL, 413, 415, 431, 405...). */
export function frameworkBody(status: number): ApiError {
  return errorBody(new DomainError('ERRORE_VALIDAZIONE', frameworkMessage(status)));
}

export function statusOf(code: ErrorCode): number {
  return STATUS_BY_CODE[code] ?? HTTP_UNPROCESSABLE;
}

export function errorBody(error: DomainError): ApiError {
  return {
    ok: false,
    errore: {
      codice: error.code,
      messaggio: error.message,
      ...(error.fields === undefined ? {} : { campi: error.fields }),
    },
  };
}

export function notFound(message: string): DomainError {
  return new DomainError('NON_TROVATO', message);
}

/** Parses `value` with `schema` or throws ERRORE_VALIDAZIONE with one message per field. */
export function parseOrThrow<T>(schema: z.ZodType<T>, value: unknown): T {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const entries = parsed.error.issues.map(
    (issue) => [issue.path.map(String).join('.') || 'input', issue.message] as const,
  );
  throw new DomainError('ERRORE_VALIDAZIONE', 'Dati non validi: controlla i campi indicati.', {
    fields: Object.fromEntries(entries.toReversed()),
  });
}

/** Fastify error handler: domain errors keep their code, framework 4xx become validation. */
export function handleError(
  error: FastifyError | Error,
  request: FastifyRequest,
  reply: FastifyReply,
): FastifyReply {
  if (error instanceof DomainError) {
    return reply.status(statusOf(error.code)).send(errorBody(error));
  }
  if (error instanceof DatabaseLostError) {
    request.log.error({ err: error }, 'database file lost');
    const lost: ApiError = {
      ok: false,
      errore: {
        codice: 'ERRORE_INTERNO',
        messaggio: 'Il database non è più disponibile: il server si sta arrestando.',
      },
    };
    return reply.status(HTTP_UNAVAILABLE).send(lost);
  }
  const status = 'statusCode' in error ? error.statusCode : undefined;
  if (status !== undefined && status >= HTTP_BAD_REQUEST && status < HTTP_INTERNAL) {
    return reply.status(status).send(frameworkBody(status));
  }
  if (isBusyError(error)) {
    request.log.warn({ err: error }, 'database busy');
    const busy = new DomainError('DATABASE_OCCUPATO', BUSY_MESSAGE);
    return reply.status(HTTP_UNAVAILABLE).header('Retry-After', '1').send(errorBody(busy));
  }
  request.log.error({ err: error }, 'unexpected error');
  const body: ApiError = {
    ok: false,
    errore: { codice: 'ERRORE_INTERNO', messaggio: INTERNAL_MESSAGE },
  };
  return reply.status(HTTP_INTERNAL).send(body);
}
