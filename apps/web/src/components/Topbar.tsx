import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useSession } from '../session.js';
import { testi } from '../testi.js';
import { useTheme } from '../theme.js';
import { Icon } from './Icon.js';

type Sede = { id_sede: number; nome: string };

export function Topbar() {
  const { utente, logout } = useSession();
  const { theme, toggle } = useTheme();
  const [sede, setSede] = useState<string | null>(null);

  useEffect(() => {
    api
      .list<Sede>('/anagrafiche/sedi', { limite: 1 })
      .then((page) => setSede(page.elementi[0]?.nome ?? null))
      .catch(() => setSede(null));
  }, []);

  const initials = utente === null ? '' : `${utente.nome[0] ?? ''}${utente.cognome[0] ?? ''}`;
  return (
    <header className="topbar">
      <div className="topbar-site" title={testi.topbar.sede}>
        <Icon name="site" />
        <span>{sede ?? testi.topbar.sede}</span>
      </div>
      <div className="topbar-spacer" />
      {utente === null ? null : (
        <div className="topbar-user">
          <span className="avatar" aria-hidden="true">
            {initials.toUpperCase()}
          </span>
          <div className="topbar-user-name">
            {utente.nome} {utente.cognome}
            <small>{testi.ruoli[utente.ruolo] ?? utente.ruolo}</small>
          </div>
        </div>
      )}
      <button
        type="button"
        className="icon-btn"
        onClick={toggle}
        aria-label={theme === 'scuro' ? testi.topbar.temaChiaro : testi.topbar.temaScuro}
        title={theme === 'scuro' ? testi.topbar.temaChiaro : testi.topbar.temaScuro}
      >
        <Icon name={theme === 'scuro' ? 'sun' : 'moon'} />
      </button>
      <button type="button" className="btn" onClick={() => void logout()}>
        <Icon name="logout" />
        {testi.topbar.esci}
      </button>
    </header>
  );
}
