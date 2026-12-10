import { type ReactNode, useEffect, useRef } from 'react';
import type { Route } from '../router.js';
import { testi } from '../testi.js';
import { Sidebar } from './Sidebar.js';
import { Topbar } from './Topbar.js';

export function Layout({ route, children }: { route: Route; children: ReactNode }) {
  const mainRef = useRef<HTMLElement>(null);
  const routeKey = `${route.name}/${route.params.tipo ?? ''}`;
  const firstRender = useRef(true);

  // After a navigation, move focus to the page heading so keyboard and screen-reader users land on it.
  // biome-ignore lint/correctness/useExhaustiveDependencies: routeKey is the trigger on purpose
  useEffect(() => {
    if (firstRender.current) {
      firstRender.current = false;
      return;
    }
    const heading = mainRef.current?.querySelector<HTMLElement>('h1');
    if (heading === null || heading === undefined) return;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
  }, [routeKey]);

  return (
    <div className="shell">
      <button type="button" className="skip-link" onClick={() => mainRef.current?.focus()}>
        {testi.topbar.saltaAlContenuto}
      </button>
      <Sidebar route={route} />
      <Topbar />
      <main className="main" id="contenuto" tabIndex={-1} ref={mainRef}>
        <div className="page">{children}</div>
      </main>
    </div>
  );
}
