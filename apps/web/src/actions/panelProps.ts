import type { FieldErrors } from '../api.js';
import { testi } from '../testi.js';
import type { ArticleOption } from './pickers.js';

export type PanelProps<Row> = {
  row: Row;
  onClose: () => void;
  /** Called after the command succeeded: the owner closes the panel and reloads its list. */
  onDone: () => void;
};

export function articleOf(row: {
  id_articolo: number;
  articolo_codice: string;
  articolo_descrizione: string;
  articolo_serializzato: number;
}): ArticleOption {
  return {
    id_articolo: row.id_articolo,
    codice: row.articolo_codice,
    descrizione: row.articolo_descrizione,
    serializzato: row.articolo_serializzato,
  };
}

/** Local validation result: field name → Italian message. Empty when everything is fine. */
export type Problems = Readonly<Record<string, string>>;

/** The message to show next to a field: the local one first, then the server's. */
export function fieldMessage(
  local: Problems,
  server: Readonly<Record<string, string>>,
  name: string,
): string | undefined {
  return local[name] ?? server[name];
}

/**
 * The panel's alert text: the server's general message plus every field error that no field in
 * the panel displays (so a rejection is never silent), each with its Italian label.
 */
export function panelError(
  command: { error: string | null; fieldErrors: FieldErrors },
  shown: readonly string[],
): string | null {
  const leftovers = Object.entries(command.fieldErrors)
    .filter(([name]) => !shown.includes(name))
    .map(([name, message]) => `${testi.campi[name] ?? name}: ${message}`);
  const parts = [...(command.error === null ? [] : [command.error]), ...leftovers];
  return parts.length === 0 ? null : parts.join(' ');
}
