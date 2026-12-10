import { useEffect, useMemo, useState } from 'react';
import { api } from '../api.js';
import { Field } from '../components/Field.js';
import { testi } from '../testi.js';
import { useLoader } from '../useLoader.js';

// Pickers feed the action panels and the filters from the list endpoints, so nobody types an id.

export type ArticleOption = {
  id_articolo: number;
  codice: string;
  descrizione: string;
  serializzato: number;
};
export type LocationOption = {
  id_ubicazione: number;
  id_sede: number;
  codice: string;
  descrizione: string;
  attiva: number;
  bloccata: number;
  sede_nome: string;
};
export type SiteOption = { id_sede: number; nome: string };
export type UnitOption = {
  id_unita_prodotto: number;
  barcode_interno: string;
  seriale_produttore: string | null;
};

const SEARCH_DELAY_MS = 250;
const ARTICLE_RESULTS = 20;
const LOCATION_PAGE = 500;
const MAX_LOCATION_PAGES = 10;
const SEARCH_BOX_FROM = 15;

export const articleLabel = (a: Pick<ArticleOption, 'codice' | 'descrizione'>) =>
  `${a.codice} — ${a.descrizione}`;

/** All active locations (the endpoint pages by id, so follow the cursor, with a hard cap). */
export function useLocations() {
  return useLoader(async () => {
    const sites = await api.list<SiteOption>('/anagrafiche/sedi', { limite: LOCATION_PAGE });
    const siteName = new Map(sites.elementi.map((s) => [s.id_sede, s.nome]));
    const all: LocationOption[] = [];
    let after: string | undefined;
    for (let page = 0; page < MAX_LOCATION_PAGES; page += 1) {
      const result = await api.list<LocationOption>('/ubicazioni', {
        attiva: '1',
        limite: LOCATION_PAGE,
        dopo: after,
      });
      all.push(...result.elementi.map((l) => ({ ...l, sede_nome: siteName.get(l.id_sede) ?? '' })));
      if (result.prossimo === null) break;
      after = result.prossimo;
    }
    return all;
  }, 'ubicazioni');
}

export function useSites() {
  return useLoader(async () => (await api.list<SiteOption>('/anagrafiche/sedi')).elementi, 'sedi');
}

/** Debounced article search; `value` shows the current choice with a button to change it. */
export function ArticlePicker({
  label = testi.azioni.articolo,
  value,
  onChange,
  error,
  locked = false,
}: {
  label?: string;
  value: ArticleOption | null;
  onChange: (article: ArticleOption | null) => void;
  error?: string | undefined;
  /** The article comes from the row the panel was opened on and cannot change. */
  locked?: boolean;
}) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<ArticleOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (value !== null || text.trim() === '') {
      setResults(null);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      api
        .list<ArticleOption>('/anagrafiche/articoli', {
          cerca: text.trim(),
          limite: ARTICLE_RESULTS,
        })
        .then((page) => {
          if (!current) return;
          setFailed(false);
          setResults(page.elementi);
        })
        .catch(() => {
          if (!current) return;
          setFailed(true);
          setResults([]);
        });
    }, SEARCH_DELAY_MS);
    return () => {
      current = false;
      window.clearTimeout(timer);
    };
  }, [text, value]);

  return (
    <Field label={label} error={error}>
      {(props) =>
        value !== null ? (
          <div className="picked">
            <span id={props.id} className="picked-text">
              <strong className="mono">{value.codice}</strong> {value.descrizione}
            </span>
            {locked ? null : (
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onChange(null);
                  setText('');
                }}
              >
                {testi.azioni.scegliArticolo}
              </button>
            )}
          </div>
        ) : (
          <>
            <input
              {...props}
              className="input"
              type="search"
              autoComplete="off"
              placeholder={testi.azioni.cercaArticolo}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
            {results === null ? null : results.length === 0 ? (
              <div className="field-hint">
                {failed ? testi.azioni.erroreOpzioni : testi.azioni.nessunArticolo}
              </div>
            ) : (
              <ul className="pick-list" aria-label={testi.azioni.articolo}>
                {results.map((a) => (
                  <li key={a.id_articolo}>
                    <button type="button" className="pick-item" onClick={() => onChange(a)}>
                      <strong className="mono">{a.codice}</strong>
                      <span className="cell-sub">{a.descrizione}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        )
      }
    </Field>
  );
}

type LoadedOptions<T> = { data: T[] | null; error: string | null; loading: boolean };

/** A failed load is an error of the field; a load in progress is only a hint (not red). */
function optionsError(state: LoadedOptions<unknown>): string | undefined {
  return state.error === null ? undefined : testi.azioni.erroreOpzioni;
}
function optionsLoading(state: LoadedOptions<unknown>): string | undefined {
  return state.loading && state.error === null ? testi.azioni.caricamentoOpzioni : undefined;
}

export function LocationSelect({
  label,
  value,
  onChange,
  locations,
  error,
  idSede,
  searchable = true,
}: {
  label: string;
  value: number | null;
  onChange: (id: number | null) => void;
  locations: LoadedOptions<LocationOption>;
  /** Show a filter box above long lists (off in compact filter bars). */
  searchable?: boolean;
  error?: string | undefined;
  /** Only locations of this site are offered. */
  idSede?: number | undefined;
}) {
  const [filter, setFilter] = useState('');
  const all = useMemo(
    () => (locations.data ?? []).filter((l) => idSede === undefined || l.id_sede === idSede),
    [locations.data, idSede],
  );
  const manySites = new Set(all.map((l) => l.id_sede)).size > 1;
  const needle = filter.trim().toLowerCase();
  const shown = all.filter(
    (l) =>
      l.id_ubicazione === value ||
      needle === '' ||
      l.codice.toLowerCase().includes(needle) ||
      l.descrizione.toLowerCase().includes(needle),
  );
  return (
    <Field label={label} error={error ?? optionsError(locations)} hint={optionsLoading(locations)}>
      {(props) => (
        <>
          {searchable && all.length >= SEARCH_BOX_FROM ? (
            <input
              className="input"
              type="search"
              autoComplete="off"
              aria-label={`${label}: ${testi.elenco.cerca.toLowerCase()}`}
              placeholder={testi.elenco.cerca}
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
            />
          ) : null}
          <select
            {...props}
            className="input"
            value={value ?? ''}
            onChange={(event) =>
              onChange(event.target.value === '' ? null : Number(event.target.value))
            }
          >
            <option value="">{testi.azioni.scegliUbicazione}</option>
            {shown.map((l) => (
              <option key={l.id_ubicazione} value={l.id_ubicazione}>
                {l.codice}
                {manySites ? ` · ${l.sede_nome}` : ''}
                {l.bloccata === 1 ? ' (bloccata)' : ''}
              </option>
            ))}
          </select>
        </>
      )}
    </Field>
  );
}

export function SiteSelect({
  label = testi.azioni.sede,
  value,
  onChange,
  sites,
  error,
  locked = false,
}: {
  label?: string;
  value: number | null;
  onChange: (id: number | null) => void;
  sites: LoadedOptions<SiteOption>;
  error?: string | undefined;
  locked?: boolean;
}) {
  return (
    <Field label={label} error={error ?? optionsError(sites)} hint={optionsLoading(sites)}>
      {(props) => (
        <select
          {...props}
          className="input"
          value={value ?? ''}
          disabled={locked}
          onChange={(event) =>
            onChange(event.target.value === '' ? null : Number(event.target.value))
          }
        >
          <option value="">{testi.azioni.scegliSede}</option>
          {(sites.data ?? []).map((s) => (
            <option key={s.id_sede} value={s.id_sede}>
              {s.nome}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

/** Serial articles move one unit at a time: pick it among those at the given place and state. */
export function UnitSelect({
  idArticolo,
  idUbicazione,
  stato,
  value,
  onChange,
  error,
}: {
  idArticolo: number;
  idUbicazione: number | null;
  stato: string | null;
  value: number | null;
  onChange: (id: number | null) => void;
  error?: string | undefined;
}) {
  const units = useLoader(
    async () =>
      (
        await api.list<UnitOption>('/unita', {
          id_articolo: idArticolo,
          id_ubicazione: idUbicazione ?? undefined,
          stato: stato ?? undefined,
          limite: LOCATION_PAGE,
        })
      ).elementi,
    `${idArticolo}.${idUbicazione}.${stato}`,
  );
  const empty = !units.loading && units.error === null && (units.data ?? []).length === 0;
  return (
    <Field
      label={testi.azioni.esemplare}
      error={error ?? (units.error === null ? undefined : testi.azioni.erroreOpzioni)}
      hint={empty ? testi.azioni.nessunEsemplare : testi.azioni.esemplareHint}
    >
      {(props) => (
        <select
          {...props}
          className="input"
          value={value ?? ''}
          onChange={(event) =>
            onChange(event.target.value === '' ? null : Number(event.target.value))
          }
        >
          <option value="">{testi.azioni.scegliEsemplare}</option>
          {(units.data ?? []).map((u) => (
            <option key={u.id_unita_prodotto} value={u.id_unita_prodotto}>
              {u.seriale_produttore ?? u.barcode_interno}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}

export function ChoiceSelect({
  label,
  value,
  onChange,
  options,
  placeholder,
  error,
  hint,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: ReadonlyArray<{ value: string; label: string }>;
  placeholder?: string;
  error?: string | undefined;
  hint?: string | undefined;
}) {
  return (
    <Field label={label} error={error} hint={hint}>
      {(props) => (
        <select
          {...props}
          className="input"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        >
          {placeholder === undefined ? null : <option value="">{placeholder}</option>}
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      )}
    </Field>
  );
}
