import { type FormEvent, type ReactNode, useId } from 'react';
import { SidePanel } from '../components/SidePanel.js';
import { testi } from '../testi.js';

/**
 * Shared shell of every action panel: title, intro, the server's general error, the form and the
 * footer buttons. Submit is disabled while pending, and Enter in a field submits the form.
 */
export function ActionPanel({
  title,
  intro,
  submitLabel = testi.azioni.invia,
  danger = false,
  wide = false,
  pending,
  error,
  onSubmit,
  onClose,
  children,
}: {
  title: string;
  intro?: string;
  submitLabel?: string;
  danger?: boolean;
  wide?: boolean;
  pending: boolean;
  error: string | null;
  onSubmit: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const formId = useId();
  const handle = (event: FormEvent) => {
    event.preventDefault();
    if (!pending) onSubmit();
  };
  return (
    <SidePanel
      open
      wide={wide}
      title={title}
      onClose={pending ? () => {} : onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose} disabled={pending}>
            {testi.azioni.annulla}
          </button>
          <button
            type="submit"
            form={formId}
            className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`}
            disabled={pending}
          >
            {pending ? testi.azioni.inCorso : submitLabel}
          </button>
        </>
      }
    >
      {intro === undefined ? null : <p className="panel-intro">{intro}</p>}
      {error === null ? null : (
        <div className="alert panel-alert" role="alert">
          {error}
        </div>
      )}
      <form id={formId} className="panel-form" onSubmit={handle} noValidate>
        {children}
      </form>
    </SidePanel>
  );
}

/** Read-only recap of the row the panel was opened on. */
export function Recap({ items }: { items: ReadonlyArray<[string, ReactNode]> }) {
  return (
    <dl className="recap">
      {items.map(([label, value]) => (
        <div key={label} className="recap-row">
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}
