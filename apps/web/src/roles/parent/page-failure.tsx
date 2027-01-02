// A failed read on one of the parent's pages (T3.3). Pressing its button takes the button away: the focus goes to the
// page's heading then, not nowhere. Only for pages: a dialog and a list that goes on look after their own focus.
import { type ComponentProps, useLayoutEffect, useRef } from 'react';
import { LoadFailure } from '../../features/shell/failure.tsx';

export function PageFailure(props: ComponentProps<typeof LoadFailure>) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const own = ref.current;
    return () => {
      if (own?.contains(document.activeElement) !== true) return;
      document.querySelector<HTMLElement>('main h1')?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <div ref={ref}>
      <LoadFailure {...props} />
    </div>
  );
}
