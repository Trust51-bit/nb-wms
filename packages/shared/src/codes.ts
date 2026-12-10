/** GS1 group separator (ASCII 29): meaningful inside GS1-128 / DataMatrix payloads. */
const GS = '\u001d';

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const EDGE_CONTROL_OR_SPACE = /^[\s\u0000-\u001f\u007f]+|[\s\u0000-\u001f\u007f]+$/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const INNER_CONTROL_EXCEPT_GS = /[\u0000-\u001c\u001e\u001f\u007f]/;
/** Invisible format characters (zero-width, bidi overrides, BOM): visually identical codes. */
const FORMAT_CHARACTER = /\p{Cf}/u;

export class InvalidCodeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidCodeError';
  }
}

function upperCaseChar(char: string): string {
  const upper = char.toLocaleUpperCase('it-IT');
  return upper.length === char.length ? upper : char;
}

/**
 * C-27: codes (serials, barcodes, EAN/GTIN, SSCC, article/supplier/location codes,
 * tracking, document numbers) are stored trimmed and uppercase. Free text is not a code.
 */
export function normalizeCode(raw: string): string {
  if (!raw.isWellFormed() || raw.includes('\u0000')) {
    throw new InvalidCodeError('Il codice contiene caratteri non validi');
  }
  const trimmed = raw.replace(EDGE_CONTROL_OR_SPACE, '');
  if (trimmed.length === 0) {
    throw new InvalidCodeError('Codice vuoto');
  }
  if (INNER_CONTROL_EXCEPT_GS.test(trimmed)) {
    throw new InvalidCodeError('Il codice contiene caratteri di controllo non ammessi');
  }
  if (FORMAT_CHARACTER.test(trimmed)) {
    throw new InvalidCodeError('Il codice contiene caratteri invisibili non ammessi');
  }
  // NFC first, so NFC and NFD spellings of one code collide; again after upper-casing.
  const upper = Array.from(trimmed.normalize('NFC'), (char) =>
    char === GS ? char : upperCaseChar(char),
  ).join('');
  return upper.normalize('NFC');
}
