import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { localDayEndIso, localDayStartIso } from '../src/format.js';

// The period filters send local-day bounds; on the days the clocks change a day is 23 or 25 hours.
const HOUR_MS = 3_600_000;
let previousTz: string | undefined;

beforeAll(() => {
  previousTz = process.env.TZ;
  process.env.TZ = 'Europe/Rome';
});

afterAll(() => {
  if (previousTz === undefined) delete process.env.TZ;
  else process.env.TZ = previousTz;
});

const spanMs = (day: string) =>
  Date.parse(localDayEndIso(day) ?? '') - Date.parse(localDayStartIso(day) ?? '') + 1;

describe('local day bounds across daylight saving time (Europe/Rome)', () => {
  it('spring forward 2026-03-29 is a 23 hour day', () => {
    expect(localDayStartIso('2026-03-29')).toBe('2026-03-28T23:00:00.000Z');
    expect(localDayEndIso('2026-03-29')).toBe('2026-03-29T21:59:59.999Z');
    expect(spanMs('2026-03-29')).toBe(23 * HOUR_MS);
  });

  it('fall back 2026-10-25 is a 25 hour day', () => {
    expect(localDayStartIso('2026-10-25')).toBe('2026-10-24T22:00:00.000Z');
    expect(localDayEndIso('2026-10-25')).toBe('2026-10-25T22:59:59.999Z');
    expect(spanMs('2026-10-25')).toBe(25 * HOUR_MS);
  });

  it('an ordinary day is 24 hours', () => {
    expect(spanMs('2026-06-10')).toBe(24 * HOUR_MS);
  });
});
