import { useEffect, useState } from 'react';

const DEFAULT_DELAY_MS = 300;

/** The value, but only after it stopped changing for `delay` ms (search boxes). */
export function useDebounced<T>(value: T, delay = DEFAULT_DELAY_MS): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), delay);
    return () => window.clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
