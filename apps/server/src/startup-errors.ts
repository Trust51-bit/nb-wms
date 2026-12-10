import { DbError } from '@nbwms/db';

// Turns the errors that can stop a start (database, network) into short Italian messages that
// name the path, host or port involved (attack-3 I-5, I-6). Anything else is not recognised and
// keeps the generic "Errore imprevisto" treatment.

/** An error whose message is final: Italian, with the path or port, ready to print. */
export class StartupError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'StartupError';
  }
}

/** `modalita: 'demo'` selects the advice that fits `nbwms demo` (no backups, no NBWMS_* variables). */
export type StartupContext = {
  dbPath: string;
  host?: string;
  port?: number;
  modalita?: 'demo';
};

type SystemError = Error & { code?: string; syscall?: string };

type DbMessage = (path: string, context: StartupContext) => string;

const DB_MESSAGES: Readonly<Record<string, DbMessage>> = {
  SQLITE_CANTOPEN: (path) =>
    `Impossibile aprire il database ${path}: controlla che sia un file (non una cartella) e di avere i permessi di lettura e scrittura sulla sua cartella.`,
  SQLITE_NOTADB: (path) =>
    `Il file ${path} non è un database di NB WMS (non è un database SQLite): controlla il percorso.`,
  SQLITE_CORRUPT: (path, context) =>
    context.modalita === 'demo'
      ? `Il database ${path} è danneggiato: chiudi il programma e cancella la cartella nbwms-dati; al prossimo avvio la demo si ricrea da sola.`
      : `Il database ${path} è danneggiato: ripristinalo da una copia di sicurezza.`,
  SQLITE_READONLY: (path) =>
    `Il database ${path} è in sola lettura: servono i permessi di scrittura sul file e sulla sua cartella.`,
  SQLITE_FULL: (path) => `Disco pieno: impossibile scrivere il database ${path}.`,
  SQLITE_IOERR: (path) => `Errore di lettura o scrittura sul database ${path}.`,
  SQLITE_BUSY: (path) => `Il database ${path} è bloccato da un altro programma: riprova tra poco.`,
};

const FS_REASONS: Readonly<Record<string, string>> = {
  EACCES: 'permesso negato',
  EPERM: 'permesso negato',
  ENOENT: 'il percorso non esiste',
  ENOTDIR: 'un elemento del percorso è un file, non una cartella',
  EEXIST: 'un elemento del percorso è un file, non una cartella',
  EISDIR: 'il percorso è una cartella, non un file',
  EROFS: 'il disco è in sola lettura',
  ENOSPC: 'disco pieno',
};

const NETWORK_SYSCALLS = new Set(['listen', 'getaddrinfo']);

function causeChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = error;
  for (let depth = 0; depth < 6 && current instanceof Error; depth += 1) {
    chain.push(current);
    current = current.cause;
  }
  return chain;
}

function describeNetwork(error: SystemError, context: StartupContext): string | undefined {
  const host = context.host ?? '(indirizzo)';
  const port = context.port ?? 0;
  const choosePort = context.modalita === 'demo' ? '--porta' : 'NBWMS_PORT';
  if (error.syscall === 'getaddrinfo') {
    return `L’indirizzo di ascolto "${host}" non è valido o non è raggiungibile: controlla NBWMS_HOST.`;
  }
  switch (error.code) {
    case 'EADDRINUSE':
      return `La porta ${port} è già in uso su ${host}: un altro programma (o un’altra copia di NB WMS) è già in ascolto. Scegli un’altra porta con ${choosePort}.`;
    case 'EACCES':
      return `Permesso negato per la porta ${port} su ${host}: le porte basse richiedono privilegi speciali. Scegli un’altra porta con ${choosePort}.`;
    case 'EADDRNOTAVAIL':
      return `L’indirizzo ${host} non è disponibile su questo computer: controlla NBWMS_HOST.`;
    default:
      return `Impossibile mettersi in ascolto su ${host}:${port} (${error.code ?? 'errore di rete'}).`;
  }
}

function describeOne(error: unknown, context: StartupContext): string | undefined {
  if (error instanceof DbError) return DB_MESSAGES[error.code]?.(context.dbPath, context);
  const system = error as SystemError;
  if (system.syscall === 'uv_cwd') return 'La cartella di lavoro corrente non esiste più.';
  if (system.syscall !== undefined && NETWORK_SYSCALLS.has(system.syscall)) {
    return describeNetwork(system, context);
  }
  const reason = system.code === undefined ? undefined : FS_REASONS[system.code];
  if (system.syscall !== undefined && reason !== undefined) {
    return `Impossibile usare il database ${context.dbPath}: ${reason}.`;
  }
  return undefined;
}

/** The Italian explanation of a start-up failure, or undefined when it is not a known one. */
export function explainStartupError(
  error: unknown,
  context: StartupContext,
): StartupError | undefined {
  const chain = causeChain(error);
  for (const cause of chain) {
    const message = describeOne(cause, context);
    if (message !== undefined) return new StartupError(message, { cause: error });
  }
  const migration = chain.find(
    (cause) => cause instanceof Error && cause.name === 'MigrationError',
  );
  if (migration instanceof Error) {
    return new StartupError(`${migration.message} (database: ${context.dbPath})`, { cause: error });
  }
  return undefined;
}

/** Same as explainStartupError, but returns the original error when it is not a known one. */
export function asStartupError(error: unknown, context: StartupContext): unknown {
  return explainStartupError(error, context) ?? error;
}
