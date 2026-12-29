// The heading of a page that names itself (T1.3a), such as one person's page. It takes the focus when it
// appears, as the shell's own heading does on a page change (design §7).
import { type ReactNode, useEffect, useRef } from 'react';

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
