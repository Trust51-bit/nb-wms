import { describe, expect, it } from 'vitest';
import { QTY_TOLERANCE, roundQty } from '../src/index.js';

describe('roundQty', () => {
  it('removes floating point noise', () => {
    expect(roundQty(0.1 + 0.2)).toBe(0.3);
  });

  it('rounds to three decimals', () => {
    expect(roundQty(1.23456)).toBe(1.235);
  });

  it('exposes a tolerance of half a thousandth', () => {
    expect(QTY_TOLERANCE).toBe(0.0005);
  });
});
