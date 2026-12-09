import {
  LOCATION_TYPES,
  type LocationType,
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
const emptyToNull = (cell: string) => (cell === '' ? null : cell);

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
  const [zona = '', corsia = '', scaffale = '', livello = '', posizione = ''] = rest;
  let normalized: string;
  try {
    normalized = normalizeCode(codice);
  } catch {
    return 'Campo "codice" non valido';
  }
  return {
    codice: normalized,
    descrizione,
    tipo: tipo as LocationType,
    zona: emptyToNull(zona),
    corsia: emptyToNull(corsia),
    scaffale: emptyToNull(scaffale),
    livello: emptyToNull(livello),
    posizione: emptyToNull(posizione),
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
