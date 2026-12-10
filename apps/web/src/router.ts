import { useEffect, useState } from 'react';

export type RouteName =
  | 'accesso'
  | 'cruscotto'
  | 'giacenze'
  | 'disponibilita'
  | 'movimenti'
  | 'ubicazioni'
  | 'riserve'
  | 'anagrafiche'
  | 'anomalie'
  | 'sistema'
  | 'non-trovata';

export type Route = { name: RouteName; params: Readonly<Record<string, string>> };

const SIMPLE: Readonly<Record<string, RouteName>> = {
  accesso: 'accesso',
  giacenze: 'giacenze',
  disponibilita: 'disponibilita',
  movimenti: 'movimenti',
  ubicazioni: 'ubicazioni',
  riserve: 'riserve',
  anomalie: 'anomalie',
  sistema: 'sistema',
};

/** decodeURIComponent throws on a stray `%`; an unreadable segment simply matches nothing. */
function safeDecode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function parseRoute(hash: string): Route {
  const path = hash.replace(/^#/, '').split('?')[0] ?? '';
  const parts = path.split('/').filter((part) => part !== '');
  const [first, second, ...rest] = parts;
  if (first === undefined) return { name: 'cruscotto', params: {} };
  if (rest.length > 0) return { name: 'non-trovata', params: {} };
  if (first === 'anagrafiche' && second !== undefined) {
    return { name: 'anagrafiche', params: { tipo: safeDecode(second) } };
  }
  // Own keys only: `__proto__` and `constructor` must not resolve through the prototype chain.
  const simple = Object.hasOwn(SIMPLE, first) ? SIMPLE[first] : undefined;
  if (simple !== undefined && second === undefined) return { name: simple, params: {} };
  return { name: 'non-trovata', params: {} };
}

export function navigate(path: string): void {
  window.location.hash = path;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseRoute(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}
