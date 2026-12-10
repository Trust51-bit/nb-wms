import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { Field } from '../components/Field.js';
import { testi } from '../testi.js';

export type OrderOption = { id_ordine: number; codice: string; cliente: string };

const SEARCH_DELAY_MS = 250;
const RESULTS = 20;
const MAX_SEARCH = 100;

/** Debounced customer-order search by code or customer name; shows the choice as code + customer. */
export function OrderPicker({
  label,
  hint,
  value,
  onChange,
  error,
  popover = false,
}: {
  label: string;
  hint?: string | undefined;
  value: OrderOption | null;
  onChange: (order: OrderOption | null) => void;
  error?: string | undefined;
  /** Results float over the page (for toolbars) instead of pushing the content down. */
  popover?: boolean;
}) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<OrderOption[] | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (value !== null || text.trim() === '') {
      setResults(null);
      return;
    }
    let current = true;
    const timer = window.setTimeout(() => {
      api
        .list<OrderOption>('/anagrafiche/ordini', { cerca: text.trim(), limite: RESULTS })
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
    <div className={popover ? 'field-pop' : undefined}>
      <Field label={label} error={error} hint={value === null ? hint : undefined}>
        {(props) =>
          value !== null ? (
            <div className="picked">
              <span id={props.id} className="picked-text">
                <strong className="mono">{value.codice}</strong> {value.cliente}
              </span>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  onChange(null);
                  setText('');
                }}
              >
                {testi.riserve.scegliOrdine}
              </button>
            </div>
          ) : (
            <>
              <input
                {...props}
                className="input"
                type="search"
                autoComplete="off"
                maxLength={MAX_SEARCH}
                placeholder={testi.riserve.cercaOrdine}
                value={text}
                onChange={(event) => setText(event.target.value)}
              />
              {results === null ? null : results.length === 0 ? (
                <div className="field-hint">
                  {failed ? testi.azioni.erroreOpzioni : testi.riserve.nessunOrdine}
                </div>
              ) : (
                <ul className="pick-list" aria-label={label}>
                  {results.map((o) => (
                    <li key={o.id_ordine}>
                      <button type="button" className="pick-item" onClick={() => onChange(o)}>
                        <strong className="mono">{o.codice}</strong>
                        <span className="cell-sub">{o.cliente}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )
        }
      </Field>
    </div>
  );
}
