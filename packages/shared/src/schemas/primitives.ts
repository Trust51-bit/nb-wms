import { normalizeCode } from '../codes.js';
import { roundQty } from '../quantity.js';
import { z } from '../zod.js';

// Validation primitives shared by every command schema (hardening wave A): bounded numbers,
// bounded and well-formed text, NFC normalization, ISO dates. Messages are in Italian.

/** Largest quantity accepted by any command (and any order line). */
export const MAX_QUANTITY = 1_000_000_000;
/** Longest code (article, location, rack part, serial, reason code). */
export const MAX_CODE_LENGTH = 64;
/** Longest name / short description. */
export const MAX_NAME_LENGTH = 200;
/** Longest long description (article description, address). */
export const MAX_DESCRIPTION_LENGTH = 500;
/** Longest free note or reason (motivo, nota). */
export const MAX_NOTE_LENGTH = 1000;
/** Upper bound of non-negative master-data measures (weights, sizes, prices). */
export const MAX_MEASURE = 1_000_000_000;
export const MAX_VAT_RATE = 100;

/** Float noise allowed when checking that a quantity has at most 3 decimals. */
const DECIMAL_NOISE = 1e-7;

// biome-ignore lint/suspicious/noControlCharactersInRegex: rejecting NUL is the point
const HAS_NUL = /\u0000/;

/** No NUL (SQLite would truncate there) and no lone surrogate (it would be stored as U+FFFD). */
export function isCleanText(value: string): boolean {
  return !HAS_NUL.test(value) && value.isWellFormed();
}

const CLEAN_TEXT_MESSAGE = 'Caratteri non ammessi (carattere nullo o testo non valido)';

/** Trimmed, NFC-normalized, non-empty text of at most `max` characters, free of NUL/surrogates. */
export function boundedText(max: number) {
  return z.string().refine(isCleanText, CLEAN_TEXT_MESSAGE).trim().normalize('NFC').min(1).max(max);
}

/** Same as `boundedText`, for code-like fields (the domain upper-cases them when storing). */
export const codeText = (max: number = MAX_CODE_LENGTH) =>
  boundedText(max).refine((value) => storedCodeLength(value) <= max, CODE_TOO_LONG_MESSAGE);

const CODE_TOO_LONG_MESSAGE = 'Codice troppo lungo dopo la normalizzazione';

/** Length of the code once stored; unnormalizable input is left to the domain to reject. */
function storedCodeLength(value: string): number {
  try {
    return normalizeCode(value).length;
  } catch {
    return value.length;
  }
}

/** Canonical positive integer id (a safe integer: JSON numbers beyond 2^53 are refused). */
export const positiveId = z.number().int().positive();

/** Positive quantity up to 1e9 with at most 3 decimals (so it stays > 0 once rounded). */
export const quantity = z
  .number()
  .finite()
  .positive()
  .max(MAX_QUANTITY)
  .refine((n) => Math.abs(roundQty(n) - n) <= DECIMAL_NOISE, 'Al massimo 3 decimali')
  .refine((n) => roundQty(n) > 0, 'Quantità troppo piccola: minimo 0,001');

/** Non-negative finite measure (weight, size, price, cost). */
export const nonNegativeMeasure = z.number().finite().nonnegative().max(MAX_MEASURE);

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME =
  /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d{1,9})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

function isRealDate(year: number, month: number, day: number): boolean {
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
  );
}

/** `YYYY-MM-DD` or an ISO 8601 datetime with timezone, on a real calendar date. */
export function isIsoDateOrDateTime(value: string): boolean {
  const match = DATE.exec(value) ?? DATE_TIME.exec(value);
  if (match === null) return false;
  return isRealDate(Number(match[1]), Number(match[2]), Number(match[3]));
}

export const isoDate = z
  .string()
  .refine(isIsoDateOrDateTime, 'Data non valida: usa il formato AAAA-MM-GG o data e ora ISO 8601');

const EMAIL = /^[^\s@]+@[^\s@.][^\s@]*\.[^\s@.]+$/;
export const MAX_EMAIL_LENGTH = 254;

export const email = boundedText(MAX_EMAIL_LENGTH).refine(
  (value) => EMAIL.test(value),
  'Indirizzo email non valido',
);

const CANONICAL_ID = /^[1-9][0-9]{0,15}$/;
const CANONICAL_ZERO_OR_ID = /^(?:0|[1-9][0-9]{0,15})$/;

function canonicalInteger(pattern: RegExp, message: string) {
  return z.string().regex(pattern, message).transform(Number).refine(Number.isSafeInteger, message);
}

/** Id in a path or query string: canonical decimal digits only (no `1e3`, `0x10`, `+5`, `007`). */
export const canonicalId = canonicalInteger(
  CANONICAL_ID,
  'Id non valido: solo cifre, senza zeri iniziali',
);

/** Cursor-style id in a query string: `0` or a canonical id. */
export const canonicalCursorId = canonicalInteger(
  CANONICAL_ZERO_OR_ID,
  'Valore non valido: solo cifre, senza zeri iniziali',
);

/** Page size in a query string: canonical integer between 1 and `max`. */
export function canonicalLimit(max: number, fallback: number) {
  return canonicalInteger(CANONICAL_ID, 'Limite non valido')
    .refine((n) => n <= max, `Limite massimo: ${max}`)
    .optional()
    .transform((n) => n ?? fallback);
}
