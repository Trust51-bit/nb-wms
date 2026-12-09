import { DbError } from './errors.js';

/**
 * Converts query parameters into values `node:sqlite` binds correctly.
 * Without this, `undefined` and `Date` are silently bound as NULL and
 * booleans are not accepted by every Node 26 build.
 */
export function toSqliteParameters(parameters: ReadonlyArray<unknown>): unknown[] {
  return parameters.map((value, index) => {
    if (value === undefined) {
      throw new DbError(
        `Query parameter #${index + 1} is undefined: pass null explicitly`,
        'DB_INVALID_PARAMETER',
      );
    }
    if (typeof value === 'boolean') {
      return value ? 1 : 0;
    }
    if (value instanceof Date) {
      return value.toISOString();
    }
    return value;
  });
}
