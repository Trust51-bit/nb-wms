// @vitest-environment jsdom
import { act, createElement, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorBoundary } from '../src/components/ErrorBoundary.js';
import { testi } from '../src/testi.js';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Bomb(): ReactElement {
  throw new Error('render failed');
}

let host: HTMLElement;
let root: Root;
beforeEach(() => {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.restoreAllMocks();
});

describe('ErrorBoundary', () => {
  it('shows the Italian message and a reload button instead of a blank page', () => {
    // Arrange
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const reload = vi.fn();

    // Act
    act(() => root.render(createElement(ErrorBoundary, { reload }, createElement(Bomb))));

    // Assert
    expect(host.textContent).toContain(testi.erroreImprevisto.titolo);
    expect(host.textContent).toContain(testi.erroreImprevisto.suggerimento);
    expect(logged.mock.calls.some((call) => String(call[0]).includes('Errore di rendering'))).toBe(
      true,
    );
    const button = host.querySelector('button');
    expect(button?.textContent).toBe('Ricarica la pagina');
    act(() => button?.click());
    expect(reload).toHaveBeenCalledOnce();
  });

  it('renders its children when nothing throws', () => {
    act(() =>
      root.render(createElement(ErrorBoundary, null, createElement('p', null, 'tutto ok'))),
    );
    expect(host.textContent).toBe('tutto ok');
  });
});
