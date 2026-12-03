import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

type Kind = 'success' | 'error' | 'info';
interface Toast { id: number; kind: Kind; title: string; message?: string; }
const Ctx = createContext<(kind: Kind, title: string, message?: string) => void>(() => {});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const push = useCallback((kind: Kind, title: string, message?: string) => {
    const id = Date.now() + Math.random();
    setToasts((t) => [...t.slice(-3), { id, kind, title, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), kind === 'error' ? 6000 : 3500);
  }, []);
  const Icon = { success: CheckCircle2, error: AlertTriangle, info: Info };
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-0 z-[100] flex flex-col items-center gap-2 p-4 sm:bottom-auto sm:left-auto sm:right-0 sm:top-0 sm:items-end" aria-live="polite">
        {toasts.map((t) => {
          const I = Icon[t.kind];
          return (
            <div key={t.id} className="pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border border-black/5 bg-white p-4 shadow-lg animate-in">
              <I className={`mt-0.5 h-5 w-5 shrink-0 ${t.kind === 'success' ? 'text-emerald-600' : t.kind === 'error' ? 'text-crimson' : 'text-obsidian'}`} />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-obsidian">{t.title}</p>
                {t.message && <p className="mt-0.5 text-sm text-obsidian/60">{t.message}</p>}
              </div>
              <button onClick={() => setToasts((x) => x.filter((y) => y.id !== t.id))} className="text-obsidian/40 hover:text-obsidian" aria-label="Dismiss"><X className="h-4 w-4" /></button>
            </div>
          );
        })}
      </div>
    </Ctx.Provider>
  );
}

export function useToast() {
  const push = useContext(Ctx);
  return {
    success: (t: string, m?: string) => push('success', t, m),
    error: (t: string, m?: string) => push('error', t, m),
    info: (t: string, m?: string) => push('info', t, m),
    fromError: (e: unknown, fallback = 'Something went wrong') => push('error', fallback, e instanceof Error ? e.message : String(e)),
  };
}
