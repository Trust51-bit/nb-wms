import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react';

type ToastKind = 'info' | 'successo' | 'errore';
type ToastItem = { id: number; kind: ToastKind; text: string };

const TOAST_MS = 5000;
const Ctx = createContext<((text: string, kind?: ToastKind) => void) | null>(null);

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);

  const push = useCallback((text: string, kind: ToastKind = 'info') => {
    const id = nextId.current++;
    setItems((current) => [...current, { id, kind, text }]);
    window.setTimeout(() => setItems((current) => current.filter((t) => t.id !== id)), TOAST_MS);
  }, []);

  const value = useMemo(() => push, [push]);
  return (
    <Ctx.Provider value={value}>
      {children}
      <div className="toasts" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast toast-${t.kind}`}>
            {t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}

export function useToast(): (text: string, kind?: ToastKind) => void {
  const value = useContext(Ctx);
  if (value === null) throw new Error('useToast must be used inside ToastProvider');
  return value;
}
