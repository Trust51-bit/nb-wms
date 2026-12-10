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

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : dateTimeFormat.format(date);
}
