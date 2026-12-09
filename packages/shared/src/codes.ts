/** GS1 group separator (ASCII 29): meaningful inside GS1-128 / DataMatrix payloads. */
const GS = '\u001d';

/**
 * Longest code accepted (T-09). Real codes (serials, EAN/GTIN, SSCC, GS1 payloads, tracking)
 * stay well below it; the limit stops a huge input from blocking or crashing the process.
 */
export const MAX_CODE_LENGTH = 512;

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const EDGE_CONTROL_OR_SPACE = /^[\s\u0000-\u001f\u007f]+|[\s\u0000-\u001f\u007f]+$/g;
// biome-ignore lint/suspicious/noControlCharactersInRegex: matching control characters is the point
const INNER_CONTROL_EXCEPT_GS = /[\u0000-\u001c\u001e\u001f\u007f]/;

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
  if (typeof raw !== 'string') {
    throw new InvalidCodeError('Il codice deve essere un testo');
  }
  // Checked before any work, on the raw input, so an oversized value costs nothing.
  if (raw.length > MAX_CODE_LENGTH * 2) {
    throw new InvalidCodeError(`Codice troppo lungo: massimo ${MAX_CODE_LENGTH} caratteri`);
  }
  const trimmed = raw.replace(EDGE_CONTROL_OR_SPACE, '');
  if (trimmed.length === 0) {
    throw new InvalidCodeError('Codice vuoto');
  }
  if (trimmed.length > MAX_CODE_LENGTH) {
    throw new InvalidCodeError(`Codice troppo lungo: massimo ${MAX_CODE_LENGTH} caratteri`);
  }
  if (INNER_CONTROL_EXCEPT_GS.test(trimmed)) {
    throw new InvalidCodeError('Il codice contiene caratteri di controllo non ammessi');
  }
  return Array.from(trimmed, (char) => (char === GS ? char : upperCaseChar(char))).join('');
}
