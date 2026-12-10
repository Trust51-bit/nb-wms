import type { ReactNode } from 'react';
import type { Route } from '../router.js';
import { Sidebar } from './Sidebar.js';
import { Topbar } from './Topbar.js';

export function Layout({ route, children }: { route: Route; children: ReactNode }) {
  return (
    <div className="shell">
      <Sidebar route={route} />
      <Topbar />
      <main className="main" id="contenuto">
        <div className="page">{children}</div>
      </main>
    </div>
  );
}
