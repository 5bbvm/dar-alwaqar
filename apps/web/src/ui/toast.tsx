// Toast (T0.7 design §6): confirmations only, never errors that need action. It disappears after
// 4 s. The status region is always in the page, so screen readers announce the text when it is set.
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from 'react';

export const TOAST_MS = 4000;

type ShowToast = (text: string) => void;

const ToastContext = createContext<ShowToast | null>(null);

export function useToast(): ShowToast {
  const show = useContext(ToastContext);
  if (show === null) throw new Error('useToast outside ToastProvider');
  return show;
}

export function ToastProvider({ children }: { readonly children: ReactNode }) {
  // Each toast gets its own entry, so the same text twice restarts the timer.
  const [toast, setToast] = useState<{ readonly text: string; readonly id: number } | null>(null);
  const show = useCallback<ShowToast>((text) => {
    setToast((previous) => ({ text, id: (previous?.id ?? 0) + 1 }));
  }, []);
  useEffect(() => {
    if (toast === null) return;
    const timer = setTimeout(() => setToast(null), TOAST_MS);
    return () => clearTimeout(timer);
  }, [toast]);
  return (
    <ToastContext value={show}>
      {children}
      <div
        role="status"
        className="pointer-events-none fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex justify-center"
      >
        {toast === null ? null : (
          <p className="rounded-card bg-ink px-4 py-3 text-sm text-surface shadow-card">
            {toast.text}
          </p>
        )}
      </div>
    </ToastContext>
  );
}
