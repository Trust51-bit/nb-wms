// Thin client for the NB WMS REST API: envelope parsing, typed errors, one list helper.

const BASE = '/api/v1';
const HTTP_UNAUTHORIZED = 401;

export type FieldErrors = Readonly<Record<string, string>>;

export class ApiError extends Error {
  readonly status: number;
  readonly codice: string;
  readonly campi: FieldErrors | undefined;

  constructor(status: number, codice: string, messaggio: string, campi?: FieldErrors) {
    super(messaggio);
    this.name = 'ApiError';
    this.status = status;
    this.codice = codice;
    this.campi = campi;
  }

  get messaggio(): string {
    return this.message;
  }
}

export type Page<T> = { elementi: T[]; prossimo: string | null };
export type Query = Readonly<Record<string, string | number | undefined | null>>;

type Envelope =
  | { ok: true; dati: unknown; cursore_successivo?: string | null }
  | { ok: false; errore: { codice: string; messaggio: string; campi?: FieldErrors } };

/**
 * How each older list takes its cursor. giacenze and disponibilita use an opaque `cursore` and
 * answer `cursore_successivo`; movimenti, ubicazioni and riserve are plain id-ordered arrays
 * paged by `dopo_id`, with no next-cursor field (the last id of a full page is the cursor).
 * Every other list uses `dopo` and answers `{elementi, prossimo}`.
 */
const LEGACY_LISTS: Readonly<Record<string, { param: string; idKey?: string }>> = {
  '/giacenze': { param: 'cursore' },
  '/disponibilita': { param: 'cursore' },
  '/movimenti': { param: 'dopo_id', idKey: 'id_movimento' },
  '/ubicazioni': { param: 'dopo_id', idKey: 'id_ubicazione' },
  '/riserve': { param: 'dopo_id', idKey: 'id_riserva' },
};
const DEFAULT_PAGE_SIZE = 100;

function toSearch(query: Query | undefined, cursorParam = 'dopo'): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined || value === null || value === '') continue;
    params.set(key === 'dopo' ? cursorParam : key, String(value));
  }
  const text = params.toString();
  return text === '' ? '' : `?${text}`;
}

async function readEnvelope(response: Response): Promise<Envelope> {
  try {
    return (await response.json()) as Envelope;
  } catch {
    return {
      ok: false,
      errore: { codice: 'RISPOSTA_NON_VALIDA', messaggio: 'Risposta del server non valida.' },
    };
  }
}

function nextCursor(
  elementi: readonly unknown[],
  envelope: { cursore_successivo?: string | null },
  idKey: string | undefined,
  query: Query | undefined,
): string | null {
  if ('cursore_successivo' in envelope) return envelope.cursore_successivo ?? null;
  const pageSize = Number(query?.limite ?? DEFAULT_PAGE_SIZE);
  const last = elementi[elementi.length - 1] as Record<string, unknown> | undefined;
  const id = idKey === undefined ? undefined : last?.[idKey];
  return elementi.length >= pageSize && id !== undefined ? String(id) : null;
}

export function createApi(fetchImpl: typeof fetch = (...args) => fetch(...args)) {
  let onUnauthorized: () => void = () => {};

  async function request(
    path: string,
    init: RequestInit,
    options: { silent401?: boolean } = {},
  ): Promise<Extract<Envelope, { ok: true }>> {
    let response: Response;
    try {
      response = await fetchImpl(`${BASE}${path}`, { credentials: 'same-origin', ...init });
    } catch {
      throw new ApiError(
        0,
        'RETE',
        'Server non raggiungibile. Controlla che NB WMS sia in esecuzione.',
      );
    }
    const envelope = await readEnvelope(response);
    if (envelope.ok && response.ok) return envelope;
    const errore = envelope.ok
      ? { codice: 'ERRORE', messaggio: 'Errore imprevisto.', campi: undefined }
      : envelope.errore;
    if (response.status === HTTP_UNAUTHORIZED && options.silent401 !== true) onUnauthorized();
    throw new ApiError(response.status, errore.codice, errore.messaggio, errore.campi);
  }

  return {
    setOnUnauthorized(callback: () => void): void {
      onUnauthorized = callback;
    },

    async get<T>(path: string, query?: Query, options?: { silent401?: boolean }): Promise<T> {
      const envelope = await request(`${path}${toSearch(query)}`, { method: 'GET' }, options);
      return envelope.dati as T;
    },

    /** Lists of both server shapes, normalized. `dopo` is the only cursor argument. */
    async list<T>(path: string, query?: Query): Promise<Page<T>> {
      const legacy = LEGACY_LISTS[path];
      const envelope = await request(`${path}${toSearch(query, legacy?.param)}`, { method: 'GET' });
      if (Array.isArray(envelope.dati)) {
        const elementi = envelope.dati as T[];
        return { elementi, prossimo: nextCursor(elementi, envelope, legacy?.idKey, query) };
      }
      const page = envelope.dati as { elementi: T[]; prossimo: string | null };
      return { elementi: page.elementi, prossimo: page.prossimo ?? null };
    },

    async command<T>(nome: string, body: unknown, key?: string): Promise<T> {
      const envelope = await request(`/comandi/${nome}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Idempotency-Key': key ?? crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      });
      return envelope.dati as T;
    },

    async send<T>(method: 'POST' | 'DELETE', path: string, body?: unknown): Promise<T> {
      const envelope = await request(
        path,
        {
          method,
          headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        },
        { silent401: true },
      );
      return envelope.dati as T;
    },
  };
}

export const api = createApi();
