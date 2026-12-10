import type { ReactNode } from 'react';

export type BadgeTone =
  | 'controllo'
  | 'disponibile'
  | 'bloccato'
  | 'riservato'
  | 'entrata'
  | 'uscita'
  | 'neutro';

export function Badge({ tone = 'neutro', children }: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${tone}`}>{children}</span>;
}
