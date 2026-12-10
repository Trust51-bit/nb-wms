// Client-side helpers for the location screens. Everything here is a convenience preview: the
// server validates again and stays authoritative (packages/domain/src/commands/locations*.ts).

/** Mirrors MAX_LOCATIONS_PER_CALL of the shared schemas (checked by a test). */
export const MAX_LOCATIONS_PER_CALL = 2000;
/** Biggest file the interface reads (the server accepts at most 2,000,000 characters). */
export const MAX_CSV_BYTES = 5 * 1024 * 1024;
/** Mirrors LOCATION_TYPES of the shared schemas (checked by a test). */
export const CSV_LOCATION_TYPES = [
  'ricevimento',
  'controllo',
  'stoccaggio',
  'prelievo',
  'quarantena',
  'cross_docking',
  'spedizione',
  'transito',
  'rientri',
] as const;
export const CSV_HEADER = [
  'codice',
  'descrizione',
  'tipo',
  'zona',
  'corsia',
  'scaffale',
  'livello',
  'posizione',
] as const;

const MAX_CODE_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 500;
const SHELF_DIGITS = 2;
const MIN_SHELF = 1;
const MAX_SHELF = 99;
const PREVIEW_CODES = 10;
const PREVIEW_ROWS = 10;
const MAX_SHOWN_ERRORS = 100;
const MAX_LINE_LENGTH = 2000;
const MAX_SCANNED_LINES = 100_000;
const SNIFF_LENGTH = 8192;
const SEPARATOR = ';';
const BOM = '﻿';

// biome-ignore lint/suspicious/noControlCharactersInRegex: detecting binary data is the point
const BINARY = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;
// biome-ignore lint/suspicious/noControlCharactersInRegex: detecting control characters is the point
const CODE_FORBIDDEN = /[\u0000-\u001f\u007f\p{Cf}]/u;

// ---------------------------------------------------------------------------------------------
// Generator preview

export type GenerateParams = {
  zona: string;
  corsie: readonly string[];
  scaffali: { da: number; a: number };
  livelli: readonly string[];
  posizioni: readonly string[];
};

/** Same shape as the server's code normalization for plain codes: trimmed, upper case. */
const normalizePart = (raw: string) => raw.trim().normalize('NFC').toLocaleUpperCase('it-IT');

function uniqueParts(values: readonly string[]): string[] {
  return [...new Set(values.map(normalizePart).filter((v) => v !== ''))];
}

function shelves(range: GenerateParams['scaffali']): string[] {
  const from = Math.max(range.da, MIN_SHELF);
  const to = Math.min(range.a, MAX_SHELF);
  if (!Number.isInteger(from) || !Number.isInteger(to) || from > to) return [];
  return Array.from({ length: to - from + 1 }, (_, i) =>
    String(from + i).padStart(SHELF_DIGITS, '0'),
  );
}

type Parts = {
  zona: string;
  corsie: string[];
  scaffali: string[];
  livelli: string[];
  posizioni: string[];
};

function partsOf(params: GenerateParams): Parts {
  return {
    zona: normalizePart(params.zona),
    corsie: uniqueParts(params.corsie),
    scaffali: shelves(params.scaffali),
    livelli: uniqueParts(params.livelli),
    posizioni: uniqueParts(params.posizioni),
  };
}

/** How many locations the generator would create (before skipping existing ones). */
export function generatedTotal(params: GenerateParams): number {
  const p = partsOf(params);
  if (p.zona === '') return 0;
  return p.corsie.length * p.scaffali.length * p.livelli.length * p.posizioni.length;
}

/** The first `limit` codes in the server's order: `zona-corsia-NN-livello-posizione`. */
export function previewGeneratedCodes(params: GenerateParams, limit = PREVIEW_CODES): string[] {
  const p = partsOf(params);
  const out: string[] = [];
  if (p.zona === '') return out;
  for (const corsia of p.corsie) {
    for (const scaffale of p.scaffali) {
      for (const livello of p.livelli) {
        for (const posizione of p.posizioni) {
          if (out.length >= limit) return out;
          out.push([p.zona, corsia, scaffale, livello, posizione].join('-'));
        }
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// CSV preview

export type CsvPreviewRow = { riga: number; celle: string[] };
/** `riga` is the 1-based file line, or null for a problem of the whole file. */
export type CsvPreviewError = { riga: number | null; messaggio: string };
export type CsvPreview = {
  /** The first rows of the file, for display. */
  righe: CsvPreviewRow[];
  errori: CsvPreviewError[];
  /** Total number of errors found (errori is capped). */
  erroriTotali: number;
  /** Data rows examined (never more than the server maximum plus one). */
  righeDati: number;
  /** True when the file was not read to its end (too many rows). */
  troncato: boolean;
};

function codeProblem(cell: string, label: string): string | null {
  if (cell.length > MAX_CODE_LENGTH || CODE_FORBIDDEN.test(cell)) {
    return `Campo "${label}" non valido`;
  }
  return null;
}

const RACK_LABELS = ['zona', 'corsia', 'scaffale', 'livello', 'posizione'] as const;

/** The first problem of one data row, or null. */
function rowProblem(cells: readonly string[], seen: Set<string>): string | null {
  if (cells.length !== CSV_HEADER.length) {
    return `Numero di colonne errato: attese ${CSV_HEADER.length}, trovate ${cells.length}`;
  }
  const [codice = '', descrizione = '', tipo = '', ...rest] = cells.map((c) =>
    c.trim().normalize('NFC'),
  );
  if (codice === '') return 'Campo "codice" obbligatorio';
  if (descrizione === '') return 'Campo "descrizione" obbligatorio';
  if (!(CSV_LOCATION_TYPES as readonly string[]).includes(tipo)) {
    return `Campo "tipo" non valido: "${tipo.slice(0, 40)}"`;
  }
  const bad = codeProblem(codice, 'codice');
  if (bad !== null) return bad;
  if (descrizione.length > MAX_DESCRIPTION_LENGTH) return 'Campo "descrizione" non valido';
  for (const [index, cell] of rest.entries()) {
    const problem = cell === '' ? null : codeProblem(cell, RACK_LABELS[index] ?? 'ubicazione');
    if (problem !== null) return problem;
  }
  const normalized = normalizePart(codice);
  if (seen.has(normalized)) return `Codice duplicato nel file: ${normalized}`;
  seen.add(normalized);
  return null;
}

/** Walks the lines lazily, so a huge file is never split in full. */
function* scanLines(text: string): Generator<{ line: number; content: string }> {
  let start = 0;
  let line = 0;
  while (start <= text.length && line < MAX_SCANNED_LINES) {
    line += 1;
    let end = start;
    while (end < text.length && text[end] !== '\n' && text[end] !== '\r') end += 1;
    yield { line, content: text.slice(start, end) };
    if (end >= text.length) return;
    start = text[end] === '\r' && text[end + 1] === '\n' ? end + 2 : end + 1;
  }
}

const fileError = (messaggio: string): CsvPreview => ({
  righe: [],
  errori: [{ riga: null, messaggio }],
  erroriTotali: 1,
  righeDati: 0,
  troncato: false,
});

/**
 * Parses a location CSV the way the server does (`;` separator, fixed header, no quoting) but
 * only as far as the server would accept it: at most `MAX_LOCATIONS_PER_CALL + 1` data rows are
 * examined, only the first few are kept for display, and binary data is refused up front.
 */
export function parseCsvPreview(input: string): CsvPreview {
  const text = input.startsWith(BOM) ? input.slice(BOM.length) : input;
  const sample = text.slice(0, SNIFF_LENGTH);
  // Binary data shows in the first bytes; a wrong encoding (Latin-1 accents) can be anywhere.
  if (BINARY.test(sample) || text.includes('\uFFFD')) {
    return fileError('Il file non sembra un file di testo CSV in formato UTF-8.');
  }
  const expected = CSV_HEADER.join(SEPARATOR);
  const errori: CsvPreviewError[] = [];
  const righe: CsvPreviewRow[] = [];
  const seen = new Set<string>();
  let total = 0;
  let dataRows = 0;
  let header = false;
  let troncato = false;
  const note = (riga: number | null, messaggio: string) => {
    total += 1;
    if (errori.length < MAX_SHOWN_ERRORS) errori.push({ riga, messaggio });
  };

  for (const { line, content } of scanLines(text)) {
    if (content.trim() === '') continue;
    if (content.length > MAX_LINE_LENGTH) {
      note(line, 'Riga troppo lunga: controlla il separatore e il formato del file');
      if (!header) return finish();
      dataRows += 1;
      continue;
    }
    if (!header) {
      header = true;
      const actual = content
        .split(SEPARATOR)
        .map((c) => c.trim().toLowerCase())
        .join(SEPARATOR);
      if (actual !== expected) {
        note(line, `Intestazione mancante o errata: attesa "${expected}"`);
        return finish();
      }
      continue;
    }
    if (dataRows >= MAX_LOCATIONS_PER_CALL) {
      note(null, `Troppe righe: massimo ${MAX_LOCATIONS_PER_CALL} ubicazioni per importazione`);
      troncato = true;
      break;
    }
    dataRows += 1;
    const cells = content.split(SEPARATOR);
    if (righe.length < PREVIEW_ROWS) righe.push({ riga: line, celle: cells });
    const problem = rowProblem(cells, seen);
    if (problem !== null) note(line, problem);
  }
  if (!header) return fileError('Il file è vuoto: manca l’intestazione.');
  if (dataRows === 0 && total === 0) {
    note(null, 'Il file non contiene ubicazioni: solo l’intestazione');
  }
  return finish();

  function finish(): CsvPreview {
    return { righe, errori, erroriTotali: total, righeDati: dataRows, troncato };
  }
}
