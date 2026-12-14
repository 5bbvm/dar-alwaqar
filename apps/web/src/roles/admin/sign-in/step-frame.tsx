// The frame of every second-factor screen (T0.7b design §5): the T0.7 login layout, bottom-anchored
// on phones and a centred card on a laptop, with the heading taking focus on arrival.
import { type ReactNode, useEffect, useRef } from 'react';
import { strings } from '../../../platform/i18n/strings.ts';

export function StepFrame({
  title,
  intro,
  children,
}: {
  readonly title: string;
  readonly intro?: string | undefined;
  readonly children: ReactNode;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  // Each screen is its own frame, so the heading takes focus whenever the screen changes.
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-160 flex-col justify-end px-4 pt-8 pb-[max(2rem,env(safe-area-inset-bottom))] lg:justify-center">
      <div className="flex flex-col gap-4 lg:mx-auto lg:w-100 lg:rounded-card lg:border lg:border-line lg:bg-surface-raised lg:p-6 lg:shadow-card">
        <div className="flex flex-col gap-1 print:hidden">
          <p className="text-sm text-ink-muted">{strings.appName}</p>
          <h1 ref={headingRef} tabIndex={-1} className="text-2xl font-semibold outline-none">
            {title}
          </h1>
          {intro ? <p className="text-ink-muted">{intro}</p> : null}
        </div>
        {children}
      </div>
    </main>
  );
}

/** «إلغاء» and the other quiet links at the foot of a step screen. */
export function StepFooter({ children }: { readonly children: ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2">{children}</div>;
}
