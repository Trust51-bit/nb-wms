import type { CSSProperties } from 'react';
import { Icon, type IconName } from './Icon.js';

export type StatTone =
  | 'primary'
  | 'disponibile'
  | 'riservato'
  | 'bloccato'
  | 'controllo'
  | 'neutro';

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'primary',
  href,
  muted = false,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: IconName;
  tone?: StatTone;
  href?: string;
  /** Text instead of a number (e.g. a feature that is not connected): smaller, grey. */
  muted?: boolean;
}) {
  const style = {
    '--stat-color': tone === 'primary' ? 'var(--primary)' : `var(--stato-${tone})`,
    '--stat-bg': tone === 'primary' ? 'var(--primary-soft)' : `var(--stato-${tone}-bg)`,
  } as CSSProperties;
  const body = (
    <>
      <div className="stat-top">
        <span>{label}</span>
        <span className="stat-icon">
          <Icon name={icon} />
        </span>
      </div>
      <div className={muted ? 'stat-value stat-value-muted' : 'stat-value'}>{value}</div>
      <div className="stat-hint">{hint ?? ' '}</div>
    </>
  );
  return href === undefined ? (
    <div className="stat" style={style}>
      {body}
    </div>
  ) : (
    <a className="stat" style={style} href={href}>
      {body}
    </a>
  );
}
