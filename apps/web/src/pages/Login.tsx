import { type FormEvent, useState } from 'react';
import { ApiError } from '../api.js';
import { Field } from '../components/Field.js';
import { Icon } from '../components/Icon.js';
import { useSession } from '../session.js';
import { testi } from '../testi.js';
import { useTheme } from '../theme.js';

const DEMO_USERS = [
  { utente: 'admin', ruolo: 'amministratore' },
  { utente: 'magazzino', ruolo: 'tecnico_magazzino' },
  { utente: 'logistica', ruolo: 'logistica' },
  { utente: 'consulta', ruolo: 'consultazione' },
] as const;
const DEMO_PASSWORD = 'demo';

export function Login() {
  const { login, avviso, clearAvviso } = useSession();
  const { theme, toggle } = useTheme();
  const [utente, setUtente] = useState('');
  const [password, setPassword] = useState('');
  const [errore, setErrore] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (pending) return;
    if (utente.trim() === '' || password === '') {
      setErrore(testi.accesso.campiObbligatori);
      return;
    }
    setPending(true);
    setErrore(null);
    try {
      await login(utente, password);
    } catch (err) {
      setErrore(err instanceof ApiError ? err.messaggio : testi.comuni.errore);
      setPending(false);
    }
  }

  const message = errore ?? avviso;
  return (
    <div className="login">
      <section className="login-hero">
        <div className="brand">
          <img src="./logo.svg" alt="" />
          {testi.app.nome}
        </div>
        <div>
          <h2>{testi.accesso.heroTitolo}</h2>
          <p>{testi.accesso.heroTesto}</p>
        </div>
        <small>{testi.accesso.heroNota}</small>
      </section>
      <main className="login-main">
        <button
          type="button"
          className="icon-btn login-theme"
          onClick={toggle}
          aria-label={theme === 'scuro' ? testi.topbar.temaChiaro : testi.topbar.temaScuro}
        >
          <Icon name={theme === 'scuro' ? 'sun' : 'moon'} />
        </button>
        <div className="login-card">
          <h1>{testi.accesso.titolo}</h1>
          <p className="page-sub">{testi.accesso.sottotitolo}</p>
          <form onSubmit={onSubmit} noValidate>
            {message === null ? null : (
              <div className="alert" role="alert">
                {message}
              </div>
            )}
            <Field label={testi.accesso.utente} hint={testi.accesso.utenteSuggerimento}>
              {(p) => (
                <input
                  {...p}
                  className="input"
                  value={utente}
                  onChange={(e) => setUtente(e.target.value)}
                  autoComplete="username"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              )}
            </Field>
            <Field label={testi.accesso.password}>
              {(p) => (
                <input
                  {...p}
                  className="input"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  autoComplete="current-password"
                />
              )}
            </Field>
            <button type="submit" className="btn btn-primary btn-block" disabled={pending}>
              {pending ? testi.accesso.inCorso : testi.accesso.entra}
            </button>
          </form>
          <section className="demo-box" aria-labelledby="demo-titolo">
            <h2 id="demo-titolo">{testi.accesso.demoTitolo}</h2>
            <div className="demo-users">
              {DEMO_USERS.map((u) => (
                <button
                  key={u.utente}
                  type="button"
                  className="demo-user"
                  onClick={() => {
                    setUtente(u.utente);
                    setPassword(DEMO_PASSWORD);
                    setErrore(null);
                    clearAvviso();
                  }}
                >
                  <strong>{u.utente}</strong>
                  <span>{testi.ruoli[u.ruolo]}</span>
                </button>
              ))}
            </div>
            <p className="demo-note">{testi.accesso.demoNota}</p>
          </section>
        </div>
      </main>
    </div>
  );
}
