import { SCOPES } from '@nbwms/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../api.js';
import { Field } from '../components/Field.js';
import { testi } from '../testi.js';
import { ActionPanel } from './ActionPanel.js';
import { TextField } from './TextField.js';

const t = testi.token;
const NAME_PATTERN = /^[a-z0-9][a-z0-9-]{0,49}$/;
const COPIED_MS = 2500;

type Created = { id: number; token: string };
type Problems = Readonly<Record<string, string>>;

/** Selects the text of an input and tries the legacy copy command; true when it copied. */
function selectAndCopy(input: HTMLInputElement | null): boolean {
  if (input === null) return false;
  input.focus();
  input.select();
  input.setSelectionRange(0, input.value.length);
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  }
}

/** Shows the clear token once. Esc and the backdrop do nothing: only the button closes it. */
function TokenReveal({ token, onClose }: { token: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<'idle' | 'copied' | 'manual'>('idle');
  const resetTimer = useRef<number | undefined>(undefined);

  useEffect(() => {
    const element = dialog.current;
    if (element !== null && !element.open) element.showModal();
    return () => {
      window.clearTimeout(resetTimer.current);
      if (element?.open) element.close();
    };
  }, []);

  const copy = useCallback(async () => {
    try {
      if (navigator.clipboard === undefined) throw new Error('no clipboard');
      await navigator.clipboard.writeText(token);
      setState('copied');
      window.clearTimeout(resetTimer.current);
      resetTimer.current = window.setTimeout(() => setState('idle'), COPIED_MS);
    } catch {
      // No clipboard API (plain http, old browser) or permission refused: select the text.
      setState(selectAndCopy(field.current) ? 'copied' : 'manual');
    }
  }, [token]);

  return (
    <dialog
      ref={dialog}
      className="dialog dialog-wide"
      aria-labelledby="token-reveal-title"
      onCancel={(event) => event.preventDefault()}
    >
      <h2 id="token-reveal-title" className="card-title">
        {t.mostraTitolo}
      </h2>
      <div className="alert alert-warn" role="alert">
        {t.mostraAvviso}
      </div>
      <Field label={t.token} hint={state === 'manual' ? t.copiaNonRiuscita : undefined}>
        {(props) => (
          <div className="copy-row">
            <input
              {...props}
              ref={field}
              className="input mono"
              readOnly
              value={token}
              onFocus={(event) => event.currentTarget.select()}
            />
            <button type="button" className="btn" onClick={() => void copy()}>
              {state === 'copied' ? t.copiato : t.copia}
            </button>
          </div>
        )}
      </Field>
      <div className="dialog-actions">
        <button type="button" className="btn btn-primary" onClick={onClose}>
          {t.fatto}
        </button>
      </div>
    </dialog>
  );
}

export function CreateToken({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [scopes, setScopes] = useState<readonly string[]>(['wms:read']);
  const [expiry, setExpiry] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [problems, setProblems] = useState<Problems>({});
  const [created, setCreated] = useState<Created | null>(null);
  const busy = useRef(false);

  const submit = async () => {
    if (busy.current) return;
    const found: Record<string, string> = {};
    if (!NAME_PATTERN.test(name.trim())) found.nome = t.erroreNome;
    if (scopes.length === 0) found.ambiti = t.erroreAmbiti;
    setProblems(found);
    setError(null);
    if (Object.keys(found).length > 0) return;
    busy.current = true;
    setPending(true);
    try {
      const result = await api.send<Created>(
        'POST',
        '/token',
        { nome: name.trim(), ambiti: scopes, ...(expiry === '' ? {} : { scade_il: expiry }) },
        { silent401: false },
      );
      setCreated(result);
      onDone();
    } catch (err) {
      busy.current = false;
      setPending(false);
      if (err instanceof ApiError) {
        setError(err.messaggio);
        setProblems(err.campi ?? {});
      } else {
        setError(testi.comuni.errore);
      }
    }
  };

  if (created !== null) return <TokenReveal token={created.token} onClose={onClose} />;

  const toggle = (scope: string, on: boolean) =>
    setScopes((current) => (on ? [...current, scope] : current.filter((s) => s !== scope)));

  return (
    <ActionPanel
      title={t.creaTitolo}
      intro={t.creaTesto}
      pending={pending}
      error={error}
      onSubmit={() => void submit()}
      onClose={onClose}
      submitLabel={t.crea}
    >
      <TextField
        label={t.nome}
        hint={t.nomeHint}
        value={name}
        onChange={setName}
        error={problems.nome}
        mono
        maxLength={60}
        autoFocus
      />
      <fieldset className="fieldset">
        <legend className="field-label">{t.ambiti}</legend>
        <div className="field-hint">{t.ambitiHint}</div>
        <div className="check-list">
          {SCOPES.map((scope) => (
            <label key={scope} className="check-item">
              <input
                type="checkbox"
                checked={scopes.includes(scope)}
                onChange={(event) => toggle(scope, event.target.checked)}
              />
              <span>
                {t.ambitiNomi[scope] ?? scope} <span className="cell-sub mono">{scope}</span>
              </span>
            </label>
          ))}
        </div>
        {problems.ambiti === undefined ? null : (
          <div className="field-error">{problems.ambiti}</div>
        )}
      </fieldset>
      <TextField
        label={t.scadenza}
        hint={t.scadenzaHint}
        value={expiry}
        onChange={setExpiry}
        error={problems.scade_il}
        type="date"
      />
    </ActionPanel>
  );
}
