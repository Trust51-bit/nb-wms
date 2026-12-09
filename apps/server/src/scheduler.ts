// Daily job scheduling in local time. Each run is armed with a fresh setTimeout computed to the
// next occurrence, so DST shifts and long sleeps never accumulate drift.

export type TimerClock = {
  now(): Date;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(handle: unknown): void;
};

export const systemTimerClock: TimerClock = {
  now: () => new Date(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
};

const HH_MM = /^([01]\d|2[0-3]):([0-5]\d)$/;

/** Next local-time occurrence of `HH:MM` strictly after `now`. */
export function nextOccurrence(now: Date, at: string): Date {
  const match = HH_MM.exec(at);
  if (match === null) throw new Error(`Orario non valido "${at}": usa il formato HH:MM.`);
  const [hours, minutes] = [Number(match[1]), Number(match[2])];
  const candidate = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hours, minutes);
  if (candidate.getTime() > now.getTime()) return candidate;
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, hours, minutes);
}

const reportToStderr = (error: unknown) =>
  process.stderr.write(
    `Job pianificato fallito: ${error instanceof Error ? error.message : String(error)}\n`,
  );

/** Runs `job` every day at `at` (local time). A failing job is reported; the next day still runs. */
export function scheduleDaily(
  at: string,
  job: () => Promise<void>,
  clock: TimerClock = systemTimerClock,
  onError: (error: unknown) => void = reportToStderr,
): { stop(): void } {
  let stopped = false;
  let handle: unknown;

  const arm = () => {
    const delay = Math.max(0, nextOccurrence(clock.now(), at).getTime() - clock.now().getTime());
    handle = clock.setTimeout(() => {
      void run();
    }, delay);
  };
  const run = async () => {
    if (stopped) return;
    try {
      await job();
    } catch (error) {
      onError(error);
    }
    if (!stopped) arm();
  };

  arm();
  return {
    stop() {
      stopped = true;
      clock.clearTimeout(handle);
    },
  };
}
