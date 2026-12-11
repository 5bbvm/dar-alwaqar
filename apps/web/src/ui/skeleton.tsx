// Skeleton (T0.7 design §6): shown for loads longer than 300 ms; a spinner only lives in buttons.
// The shapes are hidden from screen readers, which hear one "loading" line instead.
import { useEffect, useState } from 'react';
import { strings } from '../platform/i18n/strings.ts';

export const SKELETON_DELAY_MS = 300;

function Bar({ className }: { readonly className: string }) {
  return (
    <div
      className={`animate-pulse rounded-card bg-line/60 motion-reduce:animate-none ${className}`}
    />
  );
}

/** A page-shaped placeholder. It appears only after `delayMs`, so fast loads show nothing. */
export function Skeleton({ delayMs = SKELETON_DELAY_MS }: { readonly delayMs?: number }) {
  const [visible, setVisible] = useState(delayMs === 0);
  useEffect(() => {
    if (visible) return;
    const timer = setTimeout(() => setVisible(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs, visible]);
  return (
    <div aria-busy="true" className="mx-auto w-full max-w-160 px-4 py-8">
      {visible ? (
        <>
          <p className="sr-only" role="status">
            {strings.shell.loading}
          </p>
          <div aria-hidden="true" className="flex flex-col gap-4">
            <Bar className="h-8 w-2/5" />
            <Bar className="h-24 w-full" />
            <Bar className="h-24 w-full" />
          </div>
        </>
      ) : null}
    </div>
  );
}
