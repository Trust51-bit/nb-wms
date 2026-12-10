/** Minimum time between two session re-checks triggered by the tab regaining focus. */
export const SESSION_RECHECK_MIN_MS = 10_000;

/** Wraps `run` so that it fires at most once per `minIntervalMs`; extra calls are dropped. */
export function throttled(
  run: () => void,
  minIntervalMs: number = SESSION_RECHECK_MIN_MS,
  now: () => number = Date.now,
): () => void {
  let last = Number.NEGATIVE_INFINITY;
  return () => {
    const current = now();
    if (current - last < minIntervalMs) return;
    last = current;
    run();
  };
}
