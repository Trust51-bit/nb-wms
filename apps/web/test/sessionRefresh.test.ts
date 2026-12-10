// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '../src/components/Toast.js';
import { SessionProvider, useSession } from '../src/session.js';
import { SESSION_RECHECK_MIN_MS, throttled } from '../src/throttle.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('throttled', () => {
  it('runs at most once per interval', () => {
    let clock = 1_000;
    const run = vi.fn();
    const call = throttled(run, SESSION_RECHECK_MIN_MS, () => clock);
    call();
    clock += SESSION_RECHECK_MIN_MS - 1;
    call();
    expect(run).toHaveBeenCalledTimes(1);
    clock += 1;
    call();
    expect(run).toHaveBeenCalledTimes(2);
  });
});

const user = (id: number, nome: string, ruolo: string) => ({
  id,
  nome,
  cognome: 'X',
  email: `${nome}@demo.nbwms`,
  ruolo,
});

const Who = () => {
  const { utente, ruolo } = useSession();
  return createElement('p', null, `${utente?.nome ?? 'nessuno'}:${ruolo ?? '-'}`);
};

function whoAmI(): ReturnType<typeof createElement> {
  return createElement(
    ToastProvider,
    null,
    createElement(SessionProvider, null, createElement(Who)),
  );
}

let host: HTMLElement;
let root: Root;
let current: ReturnType<typeof user>;
const fetchMock = vi.fn();

const flush = () => act(async () => {});

beforeEach(() => {
  current = user(1, 'admin', 'amministratore');
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () => {
    return new Response(JSON.stringify({ ok: true, dati: { utente: current } }), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  });
  vi.stubGlobal('fetch', fetchMock);
  vi.useFakeTimers({ toFake: ['Date'] });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('session re-check on focus', () => {
  it('shows the new role after another tab logged in as someone else', async () => {
    act(() => root.render(whoAmI()));
    await flush();
    expect(host.textContent).toBe('admin:amministratore');

    current = user(2, 'consulta', 'consultazione');
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await flush();
    expect(host.textContent).toBe('consulta:consultazione');
  });

  it('asks the server at most once every 10 seconds, also across visibilitychange', async () => {
    act(() => root.render(whoAmI()));
    await flush();
    const callsAtStart = fetchMock.mock.calls.length; // the initial /sessione

    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchMock.mock.calls.length).toBe(callsAtStart + 1);

    vi.setSystemTime(Date.now() + SESSION_RECHECK_MIN_MS);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(fetchMock.mock.calls.length).toBe(callsAtStart + 2);
  });
});
