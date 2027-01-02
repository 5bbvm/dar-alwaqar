// What a page says above its form after an answer (T2.2, shared since T2.4), while the button that asked stays below:
// the answer takes the focus, and the page goes there.
import { type ReactNode, useEffect, useRef } from 'react';

export function AnswerLine({
  answer,
  children,
}: {
  /** A new one for every answer, also of the same kind. */
  readonly answer: object;
  readonly children: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new answer, also of the same kind
  useEffect(() => {
    // After the closing question has given the focus back.
    const timer = setTimeout(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView({ block: 'center' });
    }, 0);
    return () => clearTimeout(timer);
  }, [answer]);
  return (
    <div ref={ref} tabIndex={-1} className="outline-none">
      {children}
    </div>
  );
}
