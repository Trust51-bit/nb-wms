import { EmptyState } from '../components/EmptyState.js';
import { testi } from '../testi.js';

/** Stand-in for screens delivered by the next tasks. */
export function Placeholder({ title, notFound = false }: { title?: string; notFound?: boolean }) {
  return (
    <>
      <div className="page-head">
        <h1 className="page-title">{title ?? testi.nonTrovata.titolo}</h1>
      </div>
      <div className="card">
        <EmptyState
          icon={notFound ? 'alert' : 'settings'}
          title={notFound ? testi.nonTrovata.titolo : testi.prossimamente.titolo}
          text={notFound ? testi.nonTrovata.testo : testi.prossimamente.testo}
        />
      </div>
    </>
  );
}
