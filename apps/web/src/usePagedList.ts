import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api, type Query } from './api.js';
import { testi } from './testi.js';

export type PagedList<T> = {
  rows: T[];
  /** True while the first page (or a reload) is loading. */
  loading: boolean;
  loadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  loadMore: () => void;
  /** Reloads from the first page with the same filters (after a command succeeded). */
  reload: () => void;
};

/**
 * A filtered list read page by page. Changing `query` starts over; answers of superseded
 * requests are dropped. Rows already on screen stay visible while a reload is in flight.
 */
export function usePagedList<T>(path: string, query: Query): PagedList<T> {
  const [rows, setRows] = useState<T[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const latest = useRef(0);
  const cursorRef = useRef<string | null>(null);
  const queryRef = useRef(query);
  queryRef.current = query;
  const key = JSON.stringify([path, query]);

  const fail = useCallback((err: unknown) => {
    if (err instanceof ApiError && err.status === 401) return; // the session handles it
    setError(err instanceof ApiError ? err.messaggio : testi.elenco.errore);
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: `key` and `tick` are the triggers on purpose
  useEffect(() => {
    latest.current += 1;
    const mine = latest.current;
    setLoading(true);
    setLoadingMore(false);
    setError(null);
    api
      .list<T>(path, queryRef.current)
      .then((page) => {
        if (latest.current !== mine) return;
        cursorRef.current = page.prossimo;
        setRows(page.elementi);
        setCursor(page.prossimo);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (latest.current !== mine) return;
        setLoading(false);
        setRows([]);
        setCursor(null);
        cursorRef.current = null;
        fail(err);
      });
    return () => {
      latest.current += 1;
    };
  }, [key, tick, path, fail]);

  const loadMore = useCallback(() => {
    const after = cursorRef.current;
    if (after === null) return;
    const mine = latest.current;
    cursorRef.current = null; // a second click while this page is loading does nothing
    setLoadingMore(true);
    setError(null);
    api
      .list<T>(path, { ...queryRef.current, dopo: after })
      .then((page) => {
        if (latest.current !== mine) return;
        cursorRef.current = page.prossimo;
        setRows((current) => [...current, ...page.elementi]);
        setCursor(page.prossimo);
        setLoadingMore(false);
      })
      .catch((err: unknown) => {
        if (latest.current !== mine) return;
        cursorRef.current = after; // allow a retry
        setLoadingMore(false);
        fail(err);
      });
  }, [path, fail]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { rows, loading, loadingMore, hasMore: cursor !== null, error, loadMore, reload };
}
