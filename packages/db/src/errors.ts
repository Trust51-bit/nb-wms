/** SQLite extended result codes we name explicitly; others fall back to `SQLITE_<n>`. */
const SQLITE_CODE_NAMES: Readonly<Record<number, string>> = {
  1: 'SQLITE_ERROR',
  5: 'SQLITE_BUSY',
  6: 'SQLITE_LOCKED',
  19: 'SQLITE_CONSTRAINT',
  26: 'SQLITE_NOTADB',
  275: 'SQLITE_CONSTRAINT_CHECK',
  517: 'SQLITE_BUSY_SNAPSHOT',
  787: 'SQLITE_CONSTRAINT_FOREIGNKEY',
  1299: 'SQLITE_CONSTRAINT_NOTNULL',
  1555: 'SQLITE_CONSTRAINT_PRIMARYKEY',
  1811: 'SQLITE_CONSTRAINT_TRIGGER',
  2067: 'SQLITE_CONSTRAINT_UNIQUE',
};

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
    const name = SQLITE_CODE_NAMES[candidate.errcode] ?? `SQLITE_${candidate.errcode}`;
    return new DbError(message, name, { cause: error });
  }
  const code = typeof candidate.code === 'string' ? candidate.code : 'DB_UNKNOWN';
  return new DbError(message, code, { cause: error });
}
