import type { CSSProperties } from 'react';
import { Icon, type IconName } from './Icon.js';

export type StatTone = 'primary' | 'disponibile' | 'riservato' | 'bloccato' | 'controllo';

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'primary',
  href,
}: {
  label: string;
  value: string;
  hint?: string;
  icon: IconName;
  tone?: StatTone;
  href?: string;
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
      <div className="stat-value">{value}</div>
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
