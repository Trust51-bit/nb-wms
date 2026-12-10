import { Component, type ErrorInfo, type ReactNode } from 'react';
import { testi } from '../testi.js';
import { EmptyState } from './EmptyState.js';

type Props = { children?: ReactNode; reload?: () => void };
type State = { failed: boolean };

/** Last line of defence: a render exception shows a message instead of a blank page. */
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { failed: false };

  static getDerivedStateFromError(): State {
    return { failed: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Errore di rendering non gestito', error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    const reload = this.props.reload ?? (() => window.location.reload());
    return (
      <div role="alert">
        <EmptyState
          icon="alert"
          title={testi.erroreImprevisto.titolo}
          text={testi.erroreImprevisto.suggerimento}
          action={
            <button type="button" className="btn btn-primary" onClick={reload}>
              {testi.erroreImprevisto.ricarica}
            </button>
          }
        />
      </div>
    );
  }
}
