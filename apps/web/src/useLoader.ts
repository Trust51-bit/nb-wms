import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from './api.js';
import { testi } from './testi.js';

export type LoaderState<T> = {
  data: T | null;
  error: string | null;
  loading: boolean;
  reload: () => void;
};

/**
 * Runs `load` whenever `key` changes and keeps only the answer of the latest run, so a slow
 * response for an old filter can never overwrite a newer one. A 401 is left to the session.
 */
export function useLoader<T>(load: () => Promise<T>, key: string): LoaderState<T> {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [tick, setTick] = useState(0);
  const latest = useRef(0);
  const loadRef = useRef(load);
  loadRef.current = load;

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `tick` are the triggers on purpose
  useEffect(() => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setError(null);
    loadRef
      .current()
      .then((value) => {
        if (latest.current !== mine) return;
        setData(value);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (latest.current !== mine) return;
        setLoading(false);
        if (err instanceof ApiError && err.status === 401) return;
        setError(err instanceof ApiError ? err.messaggio : testi.elenco.errore);
      });
    return () => {
      latest.current += 1;
    };
  }, [key, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { data, error, loading, reload };
}
