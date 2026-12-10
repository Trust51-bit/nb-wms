import { Layout } from './components/Layout.js';
import { Spinner } from './components/Spinner.js';
import { ToastProvider } from './components/Toast.js';
import { Dashboard } from './pages/Dashboard.js';
import { Login } from './pages/Login.js';
import { Placeholder } from './pages/Placeholder.js';
import { type Route, useRoute } from './router.js';
import { SessionProvider, useSession } from './session.js';
import { testi } from './testi.js';

const TITLES: Partial<Record<Route['name'], string>> = {
  giacenze: testi.nav.giacenze,
  disponibilita: testi.nav.disponibilita,
  movimenti: testi.nav.movimenti,
  ubicazioni: testi.nav.ubicazioni,
  riserve: testi.nav.riserve,
  anomalie: testi.nav.anomalie,
  sistema: testi.nav.sistema,
};

function Screen({ route }: { route: Route }) {
  if (route.name === 'cruscotto') return <Dashboard />;
  if (route.name === 'non-trovata') return <Placeholder notFound />;
  if (route.name === 'anagrafiche') {
    return <Placeholder title={testi.nav[route.params.tipo as 'articoli'] ?? testi.nav.articoli} />;
  }
  return <Placeholder title={TITLES[route.name] ?? ''} />;
}

function Gate() {
  const { stato, utente } = useSession();
  const route = useRoute();
  if (stato === 'caricamento') return <Spinner />;
  // Without a user nothing but the login screen renders: no stale data survives a 401.
  if (utente === null) return <Login />;
  const shown: Route = route.name === 'accesso' ? { name: 'cruscotto', params: {} } : route;
  return (
    <Layout key={utente.id} route={shown}>
      <Screen route={shown} />
    </Layout>
  );
}

export function App() {
  return (
    <SessionProvider>
      <ToastProvider>
        <Gate />
      </ToastProvider>
    </SessionProvider>
  );
}
