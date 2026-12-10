import { useCallback, useEffect, useState } from 'react';

export type Theme = 'chiaro' | 'scuro';

const STORAGE_KEY = 'nbwms.tema';

function stored(): Theme | null {
  try {
    const value = localStorage.getItem(STORAGE_KEY);
    return value === 'chiaro' || value === 'scuro' ? value : null;
  } catch {
    return null;
  }
}

/** The explicit choice if any, else the operating-system preference. */
export function currentTheme(): Theme {
  return (
    stored() ?? (window.matchMedia('(prefers-color-scheme: dark)').matches ? 'scuro' : 'chiaro')
  );
}

export function applyTheme(theme: Theme): void {
  document.documentElement.dataset.tema = theme;
  try {
    localStorage.setItem(STORAGE_KEY, theme);
  } catch {
    // Storage may be blocked; the theme still applies for this page load.
  }
}

export function useTheme(): { theme: Theme; toggle: () => void } {
  const [theme, setTheme] = useState<Theme>(currentTheme);
  useEffect(() => {
    document.documentElement.dataset.tema = theme;
  }, [theme]);
  const toggle = useCallback(() => {
    const next: Theme = theme === 'scuro' ? 'chiaro' : 'scuro';
    applyTheme(next);
    setTheme(next);
  }, [theme]);
  return { theme, toggle };
}
