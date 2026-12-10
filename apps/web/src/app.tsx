import { useEffect } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { Layout } from './components/Layout.js';
import { Spinner } from './components/Spinner.js';
import { ToastProvider } from './components/Toast.js';
import { Anagrafiche, isMasterDataType, type MasterDataType } from './pages/Anagrafiche.js';
import { Anomalie } from './pages/Anomalie.js';
import { Dashboard } from './pages/Dashboard.js';
import { Disponibilita } from './pages/Disponibilita.js';
import { Giacenze } from './pages/Giacenze.js';
import { Login } from './pages/Login.js';
import { Movimenti } from './pages/Movimenti.js';
import { Placeholder } from './pages/Placeholder.js';
import { Riserve } from './pages/Riserve.js';
import { Sistema } from './pages/Sistema.js';
import { Ubicazioni } from './pages/Ubicazioni.js';
import { type Route, useRoute } from './router.js';
import { SessionProvider, useSession } from './session.js';

function Screen({ route }: { route: Route }) {
  if (route.name === 'cruscotto') return <Dashboard />;
  if (route.name === 'giacenze') return <Giacenze />;
  if (route.name === 'disponibilita') return <Disponibilita />;
  if (route.name === 'movimenti') return <Movimenti />;
  if (route.name === 'ubicazioni') return <Ubicazioni />;
  if (route.name === 'riserve') return <Riserve />;
  if (route.name === 'anomalie') return <Anomalie />;
  if (route.name === 'sistema') return <Sistema />;
  if (route.name === 'anagrafiche' && isMasterDataType(route.params.tipo ?? '')) {
    return <Anagrafiche key={route.params.tipo} type={route.params.tipo as MasterDataType} />;
  }
  return <Placeholder notFound />;
}

function Gate() {
  const { stato, utente } = useSession();
  const route = useRoute();
  const loggedInAtLogin = utente !== null && route.name === 'accesso';
  useEffect(() => {
    // A signed-in user never stays on #/accesso (replace, so Back does not return to it).
    if (loggedInAtLogin) window.history.replaceState(null, '', '#/');
  }, [loggedInAtLogin]);
  if (stato === 'caricamento') return <Spinner />;
  // Without a user nothing but the login screen renders: no stale data survives a 401.
  if (utente === null) return <Login />;
  const shown: Route = loggedInAtLogin ? { name: 'cruscotto', params: {} } : route;
  return (
    <Layout key={utente.id} route={shown}>
      <Screen route={shown} />
    </Layout>
  );
}

export function App() {
  return (
    <ErrorBoundary>
      <ToastProvider>
        <SessionProvider>
          <Gate />
        </SessionProvider>
      </ToastProvider>
    </ErrorBoundary>
  );
}
