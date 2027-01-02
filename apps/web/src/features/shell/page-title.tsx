// The heading of a page that names itself (T1.3a), such as one person's page. It takes the focus when it
// appears, as the shell's own heading does on a page change (design §7).
import { type ReactNode, useEffect, useRef } from 'react';

/**
 * A change can take away the button that asked for it: the focus goes to the page's heading then, not
 * nowhere. The ref goes around the page, or a part of it with its own heading; `data` is what it shows, null
 * while it loads.
 */
export function useKeptFocus(data: object | null, heading: 'h1' | 'h2' | 'h3' = 'h1') {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const { activeElement, body } = document;
    if (data !== null && (activeElement === null || activeElement === body)) {
      ref.current?.querySelector<HTMLElement>(heading)?.focus({ preventScroll: true });
    }
  }, [data, heading]);
  return ref;
}

export function PageTitle({ children }: { readonly children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  return (
    <h1
      ref={ref}
      tabIndex={-1}
      className="min-w-0 text-xl font-semibold wrap-anywhere outline-none"
    >
      {children}
    </h1>
  );
}
