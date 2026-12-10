import { statSync } from 'node:fs';

// Detects that the database file was deleted or replaced while the server runs (attack-3 I-2).
// SQLite keeps writing to the unlinked inode, so every answer would be "200 OK" while the data
// goes nowhere. We remember which file (device + inode) was opened and compare it with what the
// path points to now: before each request and periodically.

const DEFAULT_INTERVAL_MS = 2_000;

export class DatabaseLostError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DatabaseLostError';
  }
}

export type DatabaseWatch = {
  /** Throws DatabaseLostError (and reports it once) when the file is gone or was replaced. */
  assertIntact(): void;
  stop(): void;
};

type FileIdentity = { dev: bigint; ino: bigint };

function identityOf(path: string): FileIdentity | undefined {
  const stats = statSync(path, { bigint: true, throwIfNoEntry: false });
  return stats === undefined ? undefined : { dev: stats.dev, ino: stats.ino };
}

/**
 * Watches `path`, which must already exist (open and migrate the database first).
 * `onLost` is called once, with an Italian message, the first time the loss is noticed.
 */
export function watchDatabaseFile(
  path: string,
  onLost: (message: string) => void,
  options: { intervalMs?: number } = {},
): DatabaseWatch {
  const opened = identityOf(path);
  let lostMessage: string | undefined;

  const assertIntact = (): void => {
    if (lostMessage === undefined) {
      const now = identityOf(path);
      const same =
        now !== undefined &&
        opened !== undefined &&
        now.dev === opened.dev &&
        now.ino === opened.ino;
      if (same || opened === undefined) return;
      lostMessage = `Il file del database ${path} è stato cancellato o sostituito mentre il server era in funzione: le modifiche non verrebbero più salvate.`;
      onLost(lostMessage);
    }
    throw new DatabaseLostError(lostMessage);
  };

  const intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
  const timer =
    intervalMs > 0
      ? setInterval(() => {
          try {
            assertIntact();
          } catch {
            // already reported through onLost
          }
        }, intervalMs)
      : undefined;
  timer?.unref();

  return { assertIntact, stop: () => clearInterval(timer) };
}
