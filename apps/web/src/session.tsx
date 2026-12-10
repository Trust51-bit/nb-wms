import type { Role } from '@nbwms/shared';
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import { api } from './api.js';
import { useToast } from './components/Toast.js';
import { navigate } from './router.js';
import { testi } from './testi.js';

export type SessionUser = {
  id: number;
  nome: string;
  cognome: string;
  email: string;
  ruolo: Role;
};

type SessionValue = {
  /** `caricamento` until the first /sessione answer, then `attiva` or `anonima`. */
  stato: 'caricamento' | 'attiva' | 'anonima';
  utente: SessionUser | null;
  ruolo: Role | undefined;
  /** Message to show on the login screen (e.g. expired session). */
  avviso: string | null;
  clearAvviso: () => void;
  login: (utente: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
};

const DEMO_DOMAIN = '@demo.nbwms';
const Ctx = createContext<SessionValue | null>(null);

/** The demo users may type just `admin`; a real address is kept as typed. */
export function loginIdentifier(input: string): string {
  const trimmed = input.trim();
  return trimmed.includes('@') ? trimmed : `${trimmed}${DEMO_DOMAIN}`;
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [stato, setStato] = useState<SessionValue['stato']>('caricamento');
  const [utente, setUtente] = useState<SessionUser | null>(null);
  const [avviso, setAvviso] = useState<string | null>(null);
  const toast = useToast();

  useEffect(() => {
    // Any 401 after login means the session is gone: drop all state and go to the login screen.
    api.setOnUnauthorized(() => {
      api.newEpoch();
      setUtente(null);
      setStato('anonima');
      setAvviso(testi.accesso.sessioneScaduta);
      navigate('#/accesso');
    });
    api
      .get<{ utente: SessionUser }>('/sessione', undefined, { silent401: true })
      .then((dati) => {
        setUtente(dati.utente);
        setStato('attiva');
      })
      .catch(() => setStato('anonima'));
  }, []);

  const login = useCallback(async (nome: string, password: string) => {
    const dati = await api.send<{ utente: SessionUser }>('POST', '/sessione', {
      utente: loginIdentifier(nome),
      password,
    });
    api.newEpoch();
    setUtente(dati.utente);
    setAvviso(null);
    setStato('attiva');
    navigate('#/');
  }, []);

  const logout = useCallback(async () => {
    try {
      await api.send('DELETE', '/sessione');
    } catch {
      // The session may still be alive on the server; leave the screen anyway and say so.
      toast(testi.topbar.erroreUscita, 'errore');
    } finally {
      api.newEpoch();
      setUtente(null);
      setStato('anonima');
      setAvviso(null);
      navigate('#/accesso');
    }
  }, [toast]);

  const clearAvviso = useCallback(() => setAvviso(null), []);

  const value = useMemo<SessionValue>(
    () => ({ stato, utente, ruolo: utente?.ruolo, avviso, clearAvviso, login, logout }),
    [stato, utente, avviso, clearAvviso, login, logout],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession(): SessionValue {
  const value = useContext(Ctx);
  if (value === null) throw new Error('useSession must be used inside SessionProvider');
  return value;
}
