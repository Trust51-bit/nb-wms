import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, createApi, uuidV4 } from '../src/api.js';

type Call = { url: string; init: RequestInit };

function fakeFetch(responses: Array<{ status: number; body: unknown }>) {
  const calls: Call[] = [];
  const impl = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    const next = responses.shift();
    if (next === undefined) throw new Error('no response queued');
    return new Response(JSON.stringify(next.body), {
      status: next.status,
      headers: { 'content-type': 'application/json' },
    });
  });
  return { impl: impl as unknown as typeof fetch, calls };
}

afterEach(() => vi.restoreAllMocks());

describe('api', () => {
  it('api.command sends Idempotency-Key and parses envelope errors', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { ok: true, dati: { id: 1 } } },
      {
        status: 400,
        body: {
          ok: false,
          errore: { codice: 'ERRORE_VALIDAZIONE', messaggio: 'Dati non validi', campi: { a: 'x' } },
        },
      },
    ]);
    const api = createApi(impl);

    const result = await api.command<{ id: number }>('move-stock', { a: 1 }, 'chiave-1');
    const err = await api.command('move-stock', { a: 1 }).catch((e: unknown) => e);

    const first = new Headers(calls[0]?.init.headers);
    expect(result).toEqual({ id: 1 });
    expect(calls[0]?.url).toBe('/api/v1/comandi/move-stock');
    expect(first.get('Idempotency-Key')).toBe('chiave-1');
    expect(new Headers(calls[1]?.init.headers).get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({
      status: 400,
      codice: 'ERRORE_VALIDAZIONE',
      messaggio: 'Dati non validi',
      campi: { a: 'x' },
    });
  });

  it('redirects to login on 401 (the callback fires)', async () => {
    const { impl } = fakeFetch([
      { status: 401, body: { ok: false, errore: { codice: 'NON_AUTENTICATO', messaggio: 'No' } } },
    ]);
    const api = createApi(impl);
    const onUnauthorized = vi.fn();
    api.setOnUnauthorized(onUnauthorized);

    await expect(api.get('/cruscotto')).rejects.toMatchObject({ status: 401 });

    expect(onUnauthorized).toHaveBeenCalledTimes(1);
  });

  it('list normalizes both page shapes with one cursor argument', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { ok: true, dati: [{ id: 1 }], cursore_successivo: '1.2' } },
      { status: 200, body: { ok: true, dati: { elementi: [{ id: 2 }], prossimo: null } } },
    ]);
    const api = createApi(impl);

    const old = await api.list('/giacenze', { cerca: 'x', dopo: '1.1' });
    const fresh = await api.list('/anomalie', { dopo: 'abc', stato: undefined });

    expect(old).toEqual({ elementi: [{ id: 1 }], prossimo: '1.2' });
    expect(fresh).toEqual({ elementi: [{ id: 2 }], prossimo: null });
    expect(calls[0]?.url).toBe('/api/v1/giacenze?cerca=x&cursore=1.1');
    expect(calls[1]?.url).toBe('/api/v1/anomalie?dopo=abc');
  });

  it('list pages the id-ordered lists by dopo_id and derives the next cursor', async () => {
    const { impl, calls } = fakeFetch([
      { status: 200, body: { ok: true, dati: [{ id_movimento: 7 }, { id_movimento: 9 }] } },
      { status: 200, body: { ok: true, dati: [{ id_movimento: 10 }] } },
    ]);
    const api = createApi(impl);

    const full = await api.list('/movimenti', { limite: 2, dopo: '5' });
    const partial = await api.list('/movimenti', { limite: 2 });

    expect(calls[0]?.url).toBe('/api/v1/movimenti?limite=2&dopo_id=5');
    expect(full.prossimo).toBe('9');
    expect(partial.prossimo).toBeNull();
  });

  it('reports a network failure as a readable error', async () => {
    const impl = (async () => {
      throw new TypeError('fail');
    }) as unknown as typeof fetch;
    const api = createApi(impl);

    await expect(api.get('/x')).rejects.toMatchObject({ status: 0, codice: 'RETE' });
  });

  it('list tolerates a malformed dati payload', async () => {
    const { impl } = fakeFetch([
      { status: 200, body: { ok: true, dati: null } },
      { status: 200, body: { ok: true, dati: { elementi: 'x' } } },
    ]);
    const api = createApi(impl);

    expect(await api.list('/anomalie')).toEqual({ elementi: [], prossimo: null });
    expect(await api.list('/anomalie')).toEqual({ elementi: [], prossimo: null });
  });

  it('a 401 from a request started under an older session does not fire the callback', async () => {
    let release: (r: Response) => void = () => {};
    const slow = new Promise<Response>((resolve) => {
      release = resolve;
    });
    const api = createApi((() => slow) as unknown as typeof fetch);
    const onUnauthorized = vi.fn();
    api.setOnUnauthorized(onUnauthorized);

    const pending = api.get('/cruscotto').catch((e: unknown) => e);
    api.newEpoch(); // a new login happened while the request was in flight
    release(
      new Response(
        JSON.stringify({ ok: false, errore: { codice: 'NON_AUTENTICATO', messaggio: 'No' } }),
        {
          status: 401,
        },
      ),
    );

    expect(await pending).toMatchObject({ status: 401 });
    expect(onUnauthorized).not.toHaveBeenCalled();
  });
});

describe('uuidV4', () => {
  it('builds a valid v4 UUID from getRandomValues when randomUUID is missing', () => {
    const fake = {
      getRandomValues: (bytes: Uint8Array) => {
        bytes.forEach((_, i) => {
          bytes[i] = (i * 37 + 11) % 256;
        });
        return bytes;
      },
    } as unknown as Crypto;

    const id = uuidV4(fake);

    expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    expect(uuidV4(fake)).toBe(id);
  });

  it('api.command works when crypto.randomUUID is unavailable', async () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true });
    try {
      const { impl, calls } = fakeFetch([{ status: 200, body: { ok: true, dati: {} } }]);
      await createApi(impl).command('move-stock', {});
      expect(new Headers(calls[0]?.init.headers).get('Idempotency-Key')).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
      );
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: original, configurable: true });
    }
  });
});
