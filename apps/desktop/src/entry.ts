import { main } from '@nbwms/server';
import { makeExit, type PauseIo, pauseBeforeClosing, readEnterFrom } from './pause.js';

// Entry point of the single executable (bundled to CommonJS by scripts/build-sea.mjs).
// It is `nbwms demo` plus the arguments given on the command line, with one addition for
// people who double-click: the window is never closed before the last message was readable.

const pauseIo: PauseIo = {
  interactive: process.stdin.isTTY === true && process.stdout.isTTY === true,
  say: (line) => console.error(line),
  readEnter: () => readEnterFrom(process.stdin),
};

// A failing shutdown (for example a lost database) ends with process.exit(code): pause first.
const realExit = process.exit.bind(process);
process.exit = makeExit(pauseIo, realExit) as typeof process.exit;

function fail(message: string): void {
  console.error(message);
  void pauseBeforeClosing(pauseIo).then(() => realExit(1));
}

// The server keeps the event loop alive; when it empties, the run is over (normally an error) and the messages must stay on screen.
process.once('beforeExit', () => {
  if ((process.exitCode ?? 0) !== 0) void pauseBeforeClosing(pauseIo);
});

process.on('uncaughtException', (error) => fail(`Errore imprevisto: ${error.message}`));
process.on('unhandledRejection', (reason) =>
  fail(`Errore imprevisto: ${reason instanceof Error ? reason.message : String(reason)}`),
);

main(['demo', ...process.argv.slice(2)]).then(
  (code) => {
    process.exitCode = code;
  },
  (error: unknown) =>
    fail(`Errore imprevisto: ${error instanceof Error ? error.message : String(error)}`),
);
