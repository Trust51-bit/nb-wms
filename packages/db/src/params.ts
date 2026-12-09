import { DbError } from './errors.js';

function invalid(index: number, reason: string): DbError {
  return new DbError(`Query parameter #${index + 1} ${reason}`, 'DB_INVALID_PARAMETER');
}

function convert(value: unknown, index: number): unknown {
  if (value === null || typeof value === 'string' || value instanceof Uint8Array) {
    return value;
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw invalid(index, `is not a finite number (${value})`);
    }
    return value;
  }
  if (typeof value === 'bigint') {
    if (value > BigInt(Number.MAX_SAFE_INTEGER) || value < BigInt(Number.MIN_SAFE_INTEGER)) {
      throw invalid(index, 'is a bigint outside the safe integer range');
    }
    return value;
  }
  if (typeof value === 'boolean') {
    return value ? 1 : 0;
  }
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) {
      throw invalid(index, 'is an invalid Date');
    }
    return value.toISOString();
  }
  if (value === undefined) {
    throw invalid(index, 'is undefined: pass null explicitly');
  }
  const kind = Array.isArray(value) ? 'array' : typeof value;
  throw invalid(index, `has unsupported type ${kind}: serialize objects with JSON.stringify`);
}

/**
 * Converts query parameters into values `node:sqlite` binds correctly, rejecting the rest.
 * Without this, `undefined` and `Date` are bound as NULL, a plain object is read as named
 * parameters (shifting the other values), and NaN becomes NULL — all silently.
 */
export function toSqliteParameters(parameters: ReadonlyArray<unknown>): unknown[] {
  return parameters.map(convert);
}
