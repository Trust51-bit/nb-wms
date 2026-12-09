// Orderly shutdown with an escape hatch (attack-3 I-8, I-9): a client that never finishes its
// request must not keep the server alive, and a second signal means "stop now".

export const SHUTDOWN_TIMEOUT_MS = 10_000;
/** After forcing the connections closed, how long the work may still take before we give up. */
export const SHUTDOWN_GRACE_MS = 2_000;

export type ShutdownOptions = {
  /** Stops background work and closes the server and the database. */
  stopWork: () => Promise<void>;
  /** Drops every open connection (server.closeAllConnections()). */
  forceConnections: () => void;
  exit: (code: number) => void;
  /** Human-readable progress, in Italian. */
  log: (line: string) => void;
  timeoutMs?: number;
  graceMs?: number;
};

const EXIT_FAILURE = 1;

/** Returns the function to call on a signal or a fatal condition; only the first call stops. */
export function createShutdown(options: ShutdownOptions): (reason: string, code?: number) => void {
  const { stopWork, forceConnections, exit, log } = options;
  const timeoutMs = options.timeoutMs ?? SHUTDOWN_TIMEOUT_MS;
  const graceMs = options.graceMs ?? SHUTDOWN_GRACE_MS;
  let started = false;
  let finished = false;
  const timers: NodeJS.Timeout[] = [];

  const finish = (code: number) => {
    if (finished) return;
    finished = true;
    for (const timer of timers) clearTimeout(timer);
    exit(code);
  };

  return (reason, code = 0) => {
    if (started) {
      log('Secondo segnale ricevuto durante l’arresto: uscita forzata.');
      finish(EXIT_FAILURE);
      return;
    }
    started = true;
    log(`Arresto in corso (${reason})...`);
    timers.push(
      setTimeout(() => {
        log(
          `L’arresto ordinato supera i ${timeoutMs / 1000} s: chiudo le connessioni ancora aperte.`,
        );
        forceConnections();
        timers.push(setTimeout(() => finish(EXIT_FAILURE), graceMs));
      }, timeoutMs),
    );
    stopWork().then(
      () => finish(code),
      () => finish(EXIT_FAILURE),
    );
  };
}
