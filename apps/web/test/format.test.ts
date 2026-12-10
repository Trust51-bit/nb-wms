import { describe, expect, it } from 'vitest';
import { formatDateTime, formatQty } from '../src/format.js';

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
