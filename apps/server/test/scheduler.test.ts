import { describe, expect, it } from 'vitest';
import { nextOccurrence, scheduleDaily, type TimerClock } from '../src/scheduler.js';

type Pending = { at: number; fn: () => void; id: number };

/** Fake timers: advance() fires due callbacks in order and moves `now` to each deadline. */
function fakeClock(start: Date): TimerClock & { advance(ms: number): Promise<void> } {
  let current = start.getTime();
  let seq = 0;
  let pending: Pending[] = [];
  return {
    now: () => new Date(current),
    setTimeout(fn, ms) {
      seq += 1;
      pending = [...pending, { at: current + ms, fn, id: seq }];
      return seq;
    },
    clearTimeout(handle) {
      pending = pending.filter((p) => p.id !== handle);
    },
    async advance(ms) {
      const target = current + ms;
      for (;;) {
        const due = pending.filter((p) => p.at <= target).sort((a, b) => a.at - b.at)[0];
        if (due === undefined) break;
        pending = pending.filter((p) => p.id !== due.id);
        current = due.at;
        due.fn();
        for (let i = 0; i < 10; i += 1) await Promise.resolve();
      }
      current = target;
    },
  };
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('nextOccurrence', () => {
  it('returns today when the time is still ahead', () => {
    const next = nextOccurrence(new Date(2026, 0, 10, 1, 0), '02:30');
    expect(next).toEqual(new Date(2026, 0, 10, 2, 30));
  });

  it('returns tomorrow when the time has passed or is now', () => {
    expect(nextOccurrence(new Date(2026, 0, 10, 2, 30), '02:30')).toEqual(
      new Date(2026, 0, 11, 2, 30),
    );
  });
});

describe('scheduleDaily', () => {
  it('runs the job at the time and again the next day', async () => {
    const clock = fakeClock(new Date(2026, 0, 10, 1, 0));
    let runs = 0;
    const handle = scheduleDaily(
      '02:30',
      async () => {
        runs += 1;
      },
      clock,
    );

    await clock.advance(HOUR);
    expect(runs).toBe(0);
    await clock.advance(30 * 60_000);
    expect(runs).toBe(1);
    await clock.advance(DAY);
    expect(runs).toBe(2);
    handle.stop();
  });

  it('logs a failing job and still runs the next day', async () => {
    const clock = fakeClock(new Date(2026, 0, 10, 1, 0));
    const errors: unknown[] = [];
    let runs = 0;
    scheduleDaily(
      '02:30',
      async () => {
        runs += 1;
        if (runs === 1) throw new Error('boom');
      },
      clock,
      (error) => errors.push(error),
    );

    await clock.advance(2 * HOUR);
    expect(errors).toHaveLength(1);
    await clock.advance(DAY);
    expect(runs).toBe(2);
  });

  it('does not run after stop()', async () => {
    const clock = fakeClock(new Date(2026, 0, 10, 1, 0));
    let runs = 0;
    const handle = scheduleDaily(
      '02:30',
      async () => {
        runs += 1;
      },
      clock,
    );
    handle.stop();
    await clock.advance(2 * DAY);
    expect(runs).toBe(0);
  });

  it('rejects an invalid time', () => {
    expect(() => scheduleDaily('25:00', async () => {})).toThrow(/HH:MM/);
  });
});
