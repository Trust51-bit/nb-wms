import { useRef, useState } from 'react';
import { type Column, DataTable } from '../components/DataTable.js';
import { Field } from '../components/Field.js';
import { CSV_HEADER, type CsvPreview, MAX_CSV_BYTES, parseCsvPreview } from '../locations.js';
import { testi } from '../testi.js';
import { ActionPanel } from './ActionPanel.js';
import { fieldMessage, type Problems } from './panelProps.js';
import { SiteSelect, useSites } from './pickers.js';
import { useCommand } from './useCommand.js';

const t = testi.ubicazioni;
const BYTES_PER_MB = 1024 * 1024;
/** The server refuses a longer text (MAX_CSV_LENGTH in the shared schema). */
const MAX_CSV_CHARS = 2_000_000;
const MAX_SERVER_ERRORS = 100;
const ROW_KEY = /^riga_(\d+)$/;

export type ImportResult = { creati: number };
type Problem = { riga: number | null; messaggio: string };

/** Server per-row errors (`riga_N`) first, in line order, then whole-file ones. */
export function serverProblems(fields: Readonly<Record<string, string>>): Problem[] {
  const rows: Problem[] = [];
  const others: Problem[] = [];
  for (const [key, messaggio] of Object.entries(fields)) {
    if (key === 'id_sede') continue; // shown next to the site selector
    const match = ROW_KEY.exec(key);
    if (match === null) others.push({ riga: null, messaggio });
    else rows.push({ riga: Number(match[1]), messaggio });
  }
  rows.sort((a, b) => (a.riga ?? 0) - (b.riga ?? 0));
  return [...others, ...rows];
}

const problemColumns: Column<Problem>[] = [
  { key: 'riga', header: t.colRiga, numeric: true, render: (p) => p.riga ?? t.erroreFile },
  { key: 'msg', header: t.colProblema, render: (p) => p.messaggio },
];

function ProblemTable({
  problems,
  total,
  caption,
}: {
  problems: Problem[];
  total: number;
  caption: string;
}) {
  const shown = problems.slice(0, MAX_SERVER_ERRORS);
  return (
    <div className="csv-problems">
      <p className="field-error">{t.errori(total)}</p>
      <DataTable
        caption={caption}
        columns={problemColumns}
        rows={shown}
        rowKey={(p) => `${p.riga}:${p.messaggio}`}
      />
      {total > shown.length ? (
        <p className="field-hint">{t.erroriAltri(total - shown.length)}</p>
      ) : null}
    </div>
  );
}

export function ImportLocationsCsv({
  defaultSite,
  onClose,
  onDone,
}: {
  defaultSite: number | null;
  onClose: () => void;
  onDone: (result: ImportResult) => void;
}) {
  const command = useCommand('import-locations-csv', (result) => onDone(result as ImportResult));
  const sites = useSites();
  const [site, setSite] = useState<number | null>(defaultSite);
  const [csv, setCsv] = useState<string | null>(null);
  const [preview, setPreview] = useState<CsvPreview | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  // Only the latest chosen file may fill the state (the user can pick again while one is reading).
  const reading = useRef(0);

  const pick = async (file: File | undefined) => {
    reading.current += 1;
    const mine = reading.current;
    setCsv(null);
    setPreview(null);
    setFileProblem(null);
    command.clearError();
    if (file === undefined) return;
    if (file.size > MAX_CSV_BYTES) {
      setFileProblem(t.fileTroppoGrande(MAX_CSV_BYTES / BYTES_PER_MB));
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      if (reading.current === mine) setFileProblem(t.fileNonLeggibile);
      return;
    }
    if (reading.current !== mine) return;
    if (text.length > MAX_CSV_CHARS) {
      setFileProblem(t.fileTroppoLungo);
      return;
    }
    setCsv(text);
    setPreview(parseCsvPreview(text));
  };

  const submit = () => {
    const found: Record<string, string> = {};
    if (site === null) found.id_sede = testi.azioni.errori.sede;
    if (csv === null || preview === null) found.csv = fileProblem ?? t.nessunFile;
    else if (preview.erroriTotali > 0) found.csv = t.correggiErrori;
    setProblems(found);
    if (Object.keys(found).length > 0 || site === null || csv === null) return;
    void command.submit({ id_sede: site, csv });
  };
  const msg = (name: string) => fieldMessage(problems, command.fieldErrors, name);
  const rejected = serverProblems(command.fieldErrors);

  return (
    <ActionPanel
      title={t.importaTitolo}
      intro={t.importaTesto}
      wide
      pending={command.pending}
      error={command.error}
      onSubmit={submit}
      onClose={onClose}
      submitLabel={t.importa}
    >
      <SiteSelect value={site} onChange={setSite} sites={sites} error={msg('id_sede')} />
      <Field
        label={t.scegliFile}
        error={fileProblem ?? msg('csv')}
        hint={`${t.importaFormato}: ${CSV_HEADER.join(';')}`}
      >
        {(props) => (
          <input
            {...props}
            className="input"
            type="file"
            accept=".csv,text/csv,text/plain"
            disabled={command.pending}
            onChange={(event) => {
              const file = event.target.files?.[0];
              void pick(file);
            }}
          />
        )}
      </Field>
      {preview === null ? null : (
        <section className="preview" aria-live="polite">
          <p className="preview-total">
            {t.fileRighe(preview.righeDati)}
            {preview.troncato ? ` · ${t.troncato}` : ''}
          </p>
          {preview.righe.length === 0 ? null : (
            <>
              <h3 className="preview-title">{t.anteprimaFile(preview.righe.length)}</h3>
              <PreviewTable preview={preview} />
            </>
          )}
          {preview.erroriTotali === 0 ? null : (
            <ProblemTable
              problems={preview.errori}
              total={preview.erroriTotali}
              caption={t.colProblema}
            />
          )}
        </section>
      )}
      {rejected.length === 0 ? null : (
        <section className="preview">
          <h3 className="preview-title">{t.erroriServer}</h3>
          <ProblemTable problems={rejected} total={rejected.length} caption={t.erroriServer} />
        </section>
      )}
    </ActionPanel>
  );
}

function PreviewTable({ preview }: { preview: CsvPreview }) {
  const failing = new Set(preview.errori.map((e) => e.riga));
  const columns: Column<CsvPreview['righe'][number]>[] = [
    { key: 'riga', header: t.colRiga, numeric: true, render: (r) => r.riga },
    ...CSV_HEADER.map((name, index) => ({
      key: name,
      header: name,
      render: (r: CsvPreview['righe'][number]) => (
        <span className="mono">{r.celle[index] ?? ''}</span>
      ),
    })),
  ];
  return (
    <DataTable
      caption={t.anteprima}
      columns={columns}
      rows={preview.righe}
      rowKey={(r) => r.riga}
      rowClass={(r) => (failing.has(r.riga) ? 'row-bad' : undefined)}
    />
  );
}
