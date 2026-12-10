const LOCALE = 'it-IT';
const MAX_DECIMALS = 3;

const qtyFormat = new Intl.NumberFormat(LOCALE, {
  maximumFractionDigits: MAX_DECIMALS,
  useGrouping: 'always',
});
const dateTimeFormat = new Intl.DateTimeFormat(LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
});

export function formatQty(n: number): string {
  return qtyFormat.format(n);
}

const dateFormat = new Intl.DateTimeFormat(LOCALE, {
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
});
const DATE_ONLY = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A `YYYY-MM-DD` date (or a full timestamp) as dd/mm/yyyy, without time-zone shifts. */
export function formatDate(value: string): string {
  const match = DATE_ONLY.exec(value);
  const date =
    match === null
      ? new Date(value)
      : new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isNaN(date.getTime()) ? value : dateFormat.format(date);
}

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
}

const LAST_HOUR = 23;
const LAST_MINUTE_OR_SECOND = 59;
const LAST_MILLISECOND = 999;

function localDayParts(day: string): [number, number, number] | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (match === null) return null;
  const [year, month, date] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const probe = new Date(year, month - 1, date);
  const real =
    probe.getFullYear() === year && probe.getMonth() === month - 1 && probe.getDate() === date;
  return real ? [year, month - 1, date] : null;
}

/** First instant (00:00:00.000 local time) of a `YYYY-MM-DD` day, as a UTC ISO string. */
export function localDayStartIso(day: string): string | null {
  const parts = localDayParts(day);
  return parts === null ? null : new Date(parts[0], parts[1], parts[2], 0, 0, 0, 0).toISOString();
}

/** Last instant (23:59:59.999 local time) of a `YYYY-MM-DD` day, as a UTC ISO string. */
export function localDayEndIso(day: string): string | null {
  const parts = localDayParts(day);
  if (parts === null) return null;
  return new Date(
    parts[0],
    parts[1],
    parts[2],
    LAST_HOUR,
    LAST_MINUTE_OR_SECOND,
    LAST_MINUTE_OR_SECOND,
    LAST_MILLISECOND,
  ).toISOString();
}
