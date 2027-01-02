// The bar with a page's main action (T2.2, shared since T2.4): it stays above the tabs, so acting never needs a scroll.
import type { ReactNode } from 'react';

export function ActionBar({ children }: { readonly children: ReactNode }) {
  return (
    <div className="sticky bottom-[calc(3rem+env(safe-area-inset-bottom))] z-10 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2 lg:bottom-0">
      {children}
    </div>
  );
}
