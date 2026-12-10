import { type ReactNode, useEffect, useId, useRef } from 'react';
import { testi } from '../testi.js';

/** Right-hand drawer built on a modal <dialog>: focus trap, Esc and backdrop come from the browser. */
export function SidePanel({
  open,
  title,
  onClose,
  footer,
  wide = false,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  footer?: ReactNode;
  /** A wider drawer for panels with tables. */
  wide?: boolean;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (dialog === null) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // A panel unmounted while open (its owner drops it) is closed properly: the browser then gives
  // focus back to the control that opened it.
  useEffect(() => {
    const dialog = ref.current;
    return () => {
      if (dialog?.open) dialog.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className={wide ? 'side-panel side-panel-wide' : 'side-panel'}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      {open ? (
        <>
          <div className="side-panel-head">
            <h2 id={titleId} className="card-title">
              {title}
            </h2>
            <button type="button" className="btn btn-ghost" onClick={onClose}>
              {testi.comuni.chiudi}
            </button>
          </div>
          <div className="side-panel-body">{children}</div>
          {footer === undefined ? null : <div className="side-panel-foot">{footer}</div>}
        </>
      ) : null}
    </dialog>
  );
}
