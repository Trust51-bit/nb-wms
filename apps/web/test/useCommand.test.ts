import { describe, expect, it, vi } from 'vitest';
import { createCommandRunner, shareInFlight } from '../src/actions/useCommand.js';
import { ApiError } from '../src/api.js';

function deferred<T>() {
  let resolve: (value: T) => void = () => {};
  let reject: (reason: unknown) => void = () => {};
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('createCommandRunner', () => {
  it('submits once with a stable idempotency key', async () => {
    // Arrange
    const gate = deferred<{ id: number }>();
    const send = vi.fn((_nome: string, _body: unknown, _key: string) => gate.promise);
    const runner = createCommandRunner('move-stock', { send, newKey: () => 'chiave-1' });

    // Act: two rapid submits (double click) while the first is in flight
    const first = runner.submit({ quantita: 1 });
    const second = runner.submit({ quantita: 1 });
    gate.resolve({ id: 7 });
    const [a, b] = await Promise.all([first, second]);

    // Assert
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith('move-stock', { quantita: 1 }, 'chiave-1');
    expect(a).toEqual({ ok: true, result: { id: 7 } });
    expect(b).toEqual(a);
  });

  it('reuses the key when retrying after a network error', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(0, 'RETE', 'Server non raggiungibile.'))
      .mockResolvedValueOnce({ id: 1 });
    let n = 0;
    const runner = createCommandRunner('block-stock', { send, newKey: () => `k${++n}` });

    const failed = await runner.submit({ quantita: 2 });
    const retried = await runner.submit({ quantita: 2 });

    expect(failed.ok).toBe(false);
    expect(retried.ok).toBe(true);
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.calls[0]?.[2]).toBe('k1');
    expect(send.mock.calls[1]?.[2]).toBe('k1');
    expect(n).toBe(1);
  });

  it('keeps the key even when the body is corrected after a rejection', async () => {
    const send = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(400, 'ERRORE_VALIDAZIONE', 'No', { quantita: 'x' }))
      .mockResolvedValueOnce({ id: 1 });
    const runner = createCommandRunner('reserve', { send, newKey: () => 'unica' });

    await runner.submit({ quantita: 0 });
    await runner.submit({ quantita: 1 });

    expect(send.mock.calls.map((c) => c[2])).toEqual(['unica', 'unica']);
  });

  it('maps campi errors to fields', async () => {
    const send = vi.fn().mockRejectedValue(
      new ApiError(400, 'ERRORE_VALIDAZIONE', 'Dati non validi: controlla i campi indicati.', {
        quantita: 'Deve essere positiva',
        motivo_blocco: 'Obbligatorio',
      }),
    );
    const runner = createCommandRunner('reverse-movement', { send, newKey: () => 'k' });

    const outcome = await runner.submit({});

    expect(outcome).toEqual({
      ok: false,
      message: 'Dati non validi: controlla i campi indicati.',
      fields: { quantita: 'Deve essere positiva', motivo_blocco: 'Obbligatorio' },
    });
  });

  it('reports an unexpected failure with a generic message and no fields', async () => {
    const send = vi.fn().mockRejectedValue(new Error('boom'));
    const runner = createCommandRunner('reserve', { send, newKey: () => 'k' });

    const outcome = await runner.submit({});

    expect(outcome).toEqual({ ok: false, message: 'Errore imprevisto.', fields: {} });
  });

  it('allows a new submit once the previous one has settled', async () => {
    const send = vi.fn().mockResolvedValue({});
    const runner = createCommandRunner('reserve', { send, newKey: () => 'k' });

    await runner.submit({ a: 1 });
    await runner.submit({ a: 1 });

    expect(send).toHaveBeenCalledTimes(2);
  });
});

describe('shareInFlight', () => {
  it('gives a second call made while the first runs the first call result', async () => {
    // Arrange
    const gate = deferred<boolean>();
    const work = vi.fn((_body: unknown) => gate.promise);
    const guarded = shareInFlight(work);

    // Act: a double confirm click
    const first = guarded({ a: 1 });
    const second = guarded({ a: 2 });
    gate.resolve(false);

    // Assert: one run, and both callers see the real outcome (not a made-up "busy" false)
    expect(await first).toBe(false);
    expect(await second).toBe(false);
    expect(work).toHaveBeenCalledTimes(1);
    expect(work).toHaveBeenCalledWith({ a: 1 });
  });

  it('runs again once the previous call has settled', async () => {
    const work = vi.fn(async (_body: unknown) => true);
    const guarded = shareInFlight(work);

    await guarded(1);
    await guarded(2);

    expect(work).toHaveBeenCalledTimes(2);
  });

  it('lets a later call run after a failure', async () => {
    const work = vi
      .fn<(body: unknown) => Promise<boolean>>()
      .mockRejectedValueOnce(new Error('x'))
      .mockResolvedValueOnce(true);
    const guarded = shareInFlight(work);

    await expect(guarded(1)).rejects.toThrow('x');
    expect(await guarded(1)).toBe(true);
  });
});
