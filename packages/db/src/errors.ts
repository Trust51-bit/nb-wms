/** SQLite result codes we name explicitly; an extended code falls back to its primary code. */
const SQLITE_CODE_NAMES: Readonly<Record<number, string>> = {
  1: 'SQLITE_ERROR',
  5: 'SQLITE_BUSY',
  6: 'SQLITE_LOCKED',
  8: 'SQLITE_READONLY',
  10: 'SQLITE_IOERR',
  11: 'SQLITE_CORRUPT',
  13: 'SQLITE_FULL',
  14: 'SQLITE_CANTOPEN',
  19: 'SQLITE_CONSTRAINT',
  26: 'SQLITE_NOTADB',
  275: 'SQLITE_CONSTRAINT_CHECK',
  517: 'SQLITE_BUSY_SNAPSHOT',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
};

const PRIMARY_CODE_MASK = 0xff;

/** Error raised by the database layer. `code` is the SQLite extended code name when known. */
export class DbError extends Error {
  readonly code: string;

  constructor(message: string, code: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = 'DbError';
    this.code = code;
  }
}

interface NodeSqliteError {
  code?: unknown;
  errcode?: unknown;
  message?: unknown;
}

/** Wraps an error thrown by `node:sqlite` into a DbError, keeping the original message. */
export function toDbError(error: unknown): DbError {
  if (error instanceof DbError) {
    return error;
  }
  const candidate = (error ?? {}) as NodeSqliteError;
  const message = typeof candidate.message === 'string' ? candidate.message : String(error);
  if (typeof candidate.errcode === 'number') {
    const name =
      SQLITE_CODE_NAMES[candidate.errcode] ??
      SQLITE_CODE_NAMES[candidate.errcode & PRIMARY_CODE_MASK] ??
      `SQLITE_${candidate.errcode}`;
    return new DbError(message, name, { cause: error });
  }
  const code = typeof candidate.code === 'string' ? candidate.code : 'DB_UNKNOWN';
  return new DbError(message, code, { cause: error });
}

const BUSY_CODES = new Set(['SQLITE_BUSY', 'SQLITE_BUSY_SNAPSHOT', 'SQLITE_LOCKED']);
const BUSY_MESSAGE = /database (?:table )?is locked/i;

/** Whether the error (or its cause chain) is SQLite reporting a lock held by someone else. */
export function isBusyError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 5 && current instanceof Error; depth += 1) {
    if (current instanceof DbError && BUSY_CODES.has(current.code)) return true;
    if (BUSY_MESSAGE.test(current.message)) return true;
    current = current.cause;
  }
  return false;
}
