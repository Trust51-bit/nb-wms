import type { ErrorCode } from './errors.js';

export type ApiOk<T> = { ok: true; dati: T };

export type ApiError = {
  ok: false;
  errore: { codice: ErrorCode; messaggio: string; campi?: Record<string, string> };
};

export type ApiResponse<T> = ApiOk<T> | ApiError;
