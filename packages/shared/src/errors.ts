export const ERROR_CODES = {
  ERRORE_VALIDAZIONE: 'ERRORE_VALIDAZIONE',
  NON_AUTORIZZATO: 'NON_AUTORIZZATO',
  NON_AUTENTICATO: 'NON_AUTENTICATO',
  /** Login locked after repeated failures (HTTP 429). */
  TROPPI_TENTATIVI: 'TROPPI_TENTATIVI',
  CHIAVE_IDEMPOTENZA_RIUSATA: 'CHIAVE_IDEMPOTENZA_RIUSATA',
  SALDO_INSUFFICIENTE: 'SALDO_INSUFFICIENTE',
  RISERVA_OLTRE_DISPONIBILE: 'RISERVA_OLTRE_DISPONIBILE',
  RISERVA_NON_ATTIVA: 'RISERVA_NON_ATTIVA',
  UBICAZIONE_BLOCCATA: 'UBICAZIONE_BLOCCATA',
  UBICAZIONE_NON_ATTIVA: 'UBICAZIONE_NON_ATTIVA',
  TRANSIZIONE_NON_AMMESSA: 'TRANSIZIONE_NON_AMMESSA',
  ESEMPLARE_RICHIESTO: 'ESEMPLARE_RICHIESTO',
  ESEMPLARE_NON_TROVATO: 'ESEMPLARE_NON_TROVATO',
  CONFLITTO_VERSIONE: 'CONFLITTO_VERSIONE',
  GIA_STORNATO: 'GIA_STORNATO',
  STORNO_DI_STORNO: 'STORNO_DI_STORNO',
  RIFERIMENTO_MANCANTE: 'RIFERIMENTO_MANCANTE',
  NON_TROVATO: 'NON_TROVATO',
  RIGHE_IN_USO: 'RIGHE_IN_USO',
  IMPORT_NON_VALIDO: 'IMPORT_NON_VALIDO',
  /** The database is locked by another writer (HTTP 503): retry later. */
  DATABASE_OCCUPATO: 'DATABASE_OCCUPATO',
  /** Unexpected server failure (HTTP 500): never raised by domain code. */
  ERRORE_INTERNO: 'ERRORE_INTERNO',
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

export interface DomainErrorOptions {
  /** Per-field messages (field name to Italian message). */
  readonly fields?: Record<string, string>;
  readonly details?: unknown;
  readonly cause?: unknown;
}

/** Business-rule failure; the message is shown to the user, so it is in Italian. */
export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly fields?: Record<string, string>;
  readonly details?: unknown;

  constructor(code: ErrorCode, message: string, options: DomainErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = 'DomainError';
    this.code = code;
    if (options.fields !== undefined) this.fields = options.fields;
    if (options.details !== undefined) this.details = options.details;
  }
}
