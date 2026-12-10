import { testi } from '../testi.js';

export function Spinner({ label = testi.app.caricamento }: { label?: string }) {
  return (
    <output className="spinner-block">
      <span className="spinner" aria-hidden="true" />
      <span>{label}</span>
    </output>
  );
}
