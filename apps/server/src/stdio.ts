// Output of the command line (attack-3 I-1): a closed pipe (`nbwms ... | head`) must neither
// print a stack trace nor go unnoticed. Writes never throw; failures are remembered, and the one
// write that matters (the new token) can be awaited to know whether it was delivered.

let stdoutFailed = false;
let guarded = false;

/** Swallows 'error' events (EPIPE...) on stdout/stderr and remembers that stdout failed. */
export function guardOutput(): void {
  if (guarded) return;
  guarded = true;
  process.stdout.on('error', () => {
    stdoutFailed = true;
  });
  process.stderr.on('error', () => {});
}

export function stdoutHasFailed(): boolean {
  return stdoutFailed;
}

export function writeLine(stream: NodeJS.WriteStream, text: string): void {
  stream.write(`${text}\n`, () => {});
}

/** Resolves when the text reached the stream, rejects when the write failed (closed pipe). */
export function writeConfirmed(stream: NodeJS.WriteStream, text: string): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.write(`${text}\n`, (error) => {
      if (error) {
        stdoutFailed = true;
        reject(error);
      } else if (stdoutFailed) {
        reject(new Error('stdout non disponibile'));
      } else {
        resolve();
      }
    });
  });
}
