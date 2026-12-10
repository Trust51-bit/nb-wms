import {
  boundedText,
  codeText,
  LOCATION_TYPES,
  type LocationType,
  MAX_DESCRIPTION_LENGTH,
  MAX_LOCATION_CODE_LENGTH,
  MAX_LOCATIONS_PER_CALL,
  normalizeCode,
} from '@nbwms/shared';

// Parsing and per-row validation of the location CSV (design §Precisazioni 9).
// Plain `;`-separated format without quoting: location data never contains `;`.

const SEPARATOR = ';';
const BOM = '﻿';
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

export type CsvLocation = {
  codice: string;
  descrizione: string;
  tipo: LocationType;
  zona: string | null;
  corsia: string | null;
  scaffale: string | null;
  livello: string | null;
  posizione: string | null;
};

export type CsvParseResult =
  | { ok: true; rows: { line: number; location: CsvLocation }[] }
  | { ok: false; fields: Record<string, string> };

const fieldKey = (line: number) => `riga_${line}`;

const codeCell = codeText(MAX_LOCATION_CODE_LENGTH);
const descriptionCell = boundedText(MAX_DESCRIPTION_LENGTH);

/** Same primitives as CreateLocation / GenerateLocations; returns the stored value or an error. */
function validCode(cell: string, label: string): { value: string } | { error: string } {
  const parsed = codeCell.safeParse(cell);
  if (!parsed.success) return { error: `Campo "${label}" non valido` };
  try {
    return { value: normalizeCode(parsed.data) };
  } catch {
    return { error: `Campo "${label}" non valido` };
  }
}

const RACK_LABELS = ['zona', 'corsia', 'scaffale', 'livello', 'posizione'] as const;

function parseRow(cells: string[]): CsvLocation | string {
  if (cells.length !== CSV_HEADER.length) {
    return `Numero di colonne errato: attese ${CSV_HEADER.length}, trovate ${cells.length}`;
  }
  const [codice = '', descrizione = '', tipo = '', ...rest] = cells.map((c) =>
    c.trim().normalize('NFC'),
  );
  if (codice === '') return 'Campo "codice" obbligatorio';
  if (descrizione === '') return 'Campo "descrizione" obbligatorio';
  if (!(LOCATION_TYPES as readonly string[]).includes(tipo)) {
    return `Campo "tipo" non valido: "${tipo}"`;
  }
  const code = validCode(codice, 'codice');
  if ('error' in code) return code.error;
  if (!descriptionCell.safeParse(descrizione).success) return 'Campo "descrizione" non valido';
  const rack: (string | null)[] = [];
  for (const [index, cell] of rest.entries()) {
    if (cell === '') {
      rack.push(null);
      continue;
    }
    const part = validCode(cell, RACK_LABELS[index] ?? 'ubicazione');
    if ('error' in part) return part.error;
    rack.push(part.value);
  }
  const [zona = null, corsia = null, scaffale = null, livello = null, posizione = null] = rack;
  return {
    codice: code.value,
    descrizione,
    tipo: tipo as LocationType,
    zona,
    corsia,
    scaffale,
    livello,
    posizione,
  };
}

/** Parses the file; every error is keyed by its 1-based file line (header = line 1). */
export function parseLocationsCsv(csv: string): CsvParseResult {
  const text = csv.startsWith(BOM) ? csv.slice(BOM.length) : csv;
  const lines = text
    .split(/\r\n|\n|\r/)
    .map((content, index) => ({ line: index + 1, content }))
    .filter(({ content }) => content.trim() !== '');
  const [header, ...dataLines] = lines;
  const expected = CSV_HEADER.join(SEPARATOR);
  const actual = header?.content
    .split(SEPARATOR)
    .map((c) => c.trim().toLowerCase())
    .join(SEPARATOR);
  if (header === undefined || actual !== expected) {
    return {
      ok: false,
      fields: {
        [fieldKey(header?.line ?? 1)]: `Intestazione mancante o errata: attesa "${expected}"`,
      },
    };
  }
  if (dataLines.length === 0) {
    return {
      ok: false,
      fields: { file: 'Il file non contiene ubicazioni: solo l\u2019intestazione' },
    };
  }
  if (dataLines.length > MAX_LOCATIONS_PER_CALL) {
    return {
      ok: false,
      fields: {
        file: `Troppe righe: massimo ${MAX_LOCATIONS_PER_CALL} ubicazioni per importazione`,
      },
    };
  }
  const fields: Record<string, string> = {};
  const rows: { line: number; location: CsvLocation }[] = [];
  const seen = new Set<string>();
  for (const { line, content } of dataLines) {
    const parsed = parseRow(content.split(SEPARATOR));
    if (typeof parsed === 'string') {
      fields[fieldKey(line)] = parsed;
    } else if (seen.has(parsed.codice)) {
      fields[fieldKey(line)] = `Codice duplicato nel file: ${parsed.codice}`;
    } else {
      seen.add(parsed.codice);
      rows.push({ line, location: parsed });
    }
  }
  return Object.keys(fields).length > 0 ? { ok: false, fields } : { ok: true, rows };
}

export { fieldKey as csvFieldKey };
