import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type FieldErrors, uuidV4 } from '../api.js';
import { useToast } from '../components/Toast.js';
import { testi } from '../testi.js';

export type Outcome<T> =
  | { ok: true; result: T }
  | { ok: false; message: string; fields: FieldErrors };

type Deps = {
  send: (nome: string, body: unknown, key: string) => Promise<unknown>;
  newKey: () => string;
};

const NO_FIELDS: FieldErrors = {};

/**
 * One runner per panel opening. It owns a single idempotency key for its whole life, so a retry
 * after a network error (outcome unknown) or a corrected form can never apply the effect twice:
 * the server stores a key only when the command committed. Submits made while one is in flight
 * join it instead of sending a second request (double click, double Enter).
 */
export function createCommandRunner(
  nome: string,
  deps: Deps = { send: (n, body, key) => api.command(n, body, key), newKey: uuidV4 },
) {
  const key = deps.newKey();
  let inFlight: Promise<Outcome<unknown>> | null = null;

  async function attempt(body: unknown): Promise<Outcome<unknown>> {
    try {
      return { ok: true, result: await deps.send(nome, body, key) };
    } catch (error) {
      if (error instanceof ApiError) {
        return { ok: false, message: error.messaggio, fields: error.campi ?? NO_FIELDS };
      }
      return { ok: false, message: testi.comuni.errore, fields: NO_FIELDS };
    }
  }

  return {
    submit<T = unknown>(body: unknown): Promise<Outcome<T>> {
      if (inFlight === null) {
        inFlight = attempt(body).finally(() => {
          inFlight = null;
        });
      }
      return inFlight as Promise<Outcome<T>>;
    },
  };
}

/**
 * Makes concurrent calls share one run: a call made while another is in flight gets that run's
 * result instead of starting (or faking) a second one. Callers can therefore trust the answer.
 */
export function shareInFlight<A, R>(work: (arg: A) => Promise<R>): (arg: A) => Promise<R> {
  let current: Promise<R> | null = null;
  return (arg) => {
    if (current === null) {
      current = work(arg).finally(() => {
        current = null;
      });
    }
    return current;
  };
}

export type CommandState = {
  submit: (body: unknown) => Promise<boolean>;
  pending: boolean;
  /** General message of the last failure (server text, Italian). */
  error: string | null;
  /** Per-field messages of the last failure, keyed by the server's field names. */
  fieldErrors: FieldErrors;
  clearError: () => void;
};

/**
 * Runs a server command from a panel. Mount it with the panel's content so every opening gets a
 * fresh idempotency key. On success: toast, then `onDone` (close the panel, reload the list).
 */
export function useCommand(nome: string, onDone: (result: unknown) => void): CommandState {
  const toast = useToast();
  // One runner (hence one idempotency key) per panel opening, kept for the component's life.
  const [runner] = useState(() => createCommandRunner(nome));
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(NO_FIELDS);
  const alive = useRef(true);
  // Latest onDone without re-creating submit on every render.
  const done = useRef(onDone);
  done.current = onDone;
  const toastRef = useRef(toast);
  toastRef.current = toast;

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  const run = useRef(
    shareInFlight(async (body: unknown): Promise<boolean> => {
      setPending(true);
      setError(null);
      setFieldErrors(NO_FIELDS);
      const outcome = await runner.submit(body);
      if (outcome.ok) {
        toastRef.current(testi.azioni.registrata, 'successo');
        done.current(outcome.result);
        return true;
      }
      if (alive.current) {
        setPending(false);
        setError(outcome.message);
        setFieldErrors(outcome.fields);
      }
      return false;
    }),
  );

  const clearError = useCallback(() => {
    setError(null);
    setFieldErrors(NO_FIELDS);
  }, []);

  return { submit: run.current, pending, error, fieldErrors, clearError };
}
