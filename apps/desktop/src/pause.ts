// Keeps the console window of a double-clicked executable open until the user has read it.

export type PauseIo = {
  /** True when a person can answer: stdin and stdout are both a terminal. */
  interactive: boolean;
  say: (line: string) => void;
  /** Resolves on the next Enter key. */
  readEnter: () => Promise<void>;
};

export const PAUSE_MESSAGE = 'Premi Invio per chiudere.';

/** Waits for Enter when a person is at the terminal; does nothing in scripts and CI. */
export async function pauseBeforeClosing(io: PauseIo): Promise<void> {
  if (!io.interactive) return;
  io.say('');
  io.say(PAUSE_MESSAGE);
  await io.readEnter();
}

export function readEnterFrom(stdin: NodeJS.ReadStream): Promise<void> {
  return new Promise((done) => {
    stdin.once('data', () => {
      stdin.pause();
      done();
    });
    stdin.resume();
  });
}

/**
 * The replacement for process.exit: a failing exit waits for Enter first (only when a person is
 * at the terminal); otherwise it exits synchronously, exactly like process.exit.
 */
export function makeExit(
  io: PauseIo,
  realExit: (code?: number) => never,
): (code?: number) => never {
  return (code) => {
    if (code === undefined || code === 0 || !io.interactive) return realExit(code);
    void pauseBeforeClosing(io).then(() => realExit(code));
    return undefined as never;
  };
}
