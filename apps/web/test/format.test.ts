import { describe, expect, it } from 'vitest';
import {
  formatDate,
  formatDateTime,
  formatQty,
  localDayEndIso,
  localDayStartIso,
} from '../src/format.js';

describe('format', () => {
  it('formatQty uses it-IT', () => {
    expect(formatQty(1234.5)).toBe('1.234,5');
    expect(formatQty(0.12345)).toBe('0,123');
    expect(formatQty(-3)).toBe('-3');
  });

  it('formatDateTime renders a day-first Italian timestamp', () => {
    expect(formatDateTime('2026-12-09T10:05:00.000Z')).toMatch(/^09\/12\/2026,? \d{2}:05$/);
    expect(formatDateTime('boh')).toBe('boh');
  });
});

describe('local day bounds', () => {
  it('covers the whole local day', () => {
    const start = new Date(localDayStartIso('2026-03-10') ?? '');
    const end = new Date(localDayEndIso('2026-03-10') ?? '');

    expect([start.getFullYear(), start.getMonth(), start.getDate()]).toEqual([2026, 2, 10]);
    expect([
      start.getHours(),
      start.getMinutes(),
      start.getSeconds(),
      start.getMilliseconds(),
    ]).toEqual([0, 0, 0, 0]);
    expect([
      end.getDate(),
      end.getHours(),
      end.getMinutes(),
      end.getSeconds(),
      end.getMilliseconds(),
    ]).toEqual([10, 23, 59, 59, 999]);
  });

  it('rejects malformed or impossible days', () => {
    expect(localDayStartIso('')).toBeNull();
    expect(localDayStartIso('2026-02-30')).toBeNull();
    expect(localDayEndIso('10/03/2026')).toBeNull();
  });
});

describe('formatDate', () => {
  it('shows a date-only value without a time-zone shift', () => {
    expect(formatDate('2026-12-12')).toBe('12/12/2026');
    expect(formatDate('non-una-data')).toBe('non-una-data');
  });
});
