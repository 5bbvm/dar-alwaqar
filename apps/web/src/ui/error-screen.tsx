// Error screen (T0.7 design §6): a screen that failed to load. The message, a retry button, and the
// request ID in small text so support can trace it. `closed` says that the service is closed (D-107). Nothing is sent anywhere (D-101 item 5).
import { useEffect, useRef } from 'react';
import { strings } from '../platform/i18n/strings.ts';
import { Button } from './button.tsx';
import { RequestReference } from './request-reference.tsx';

export function ErrorScreen({
  onRetry,
  requestId,
  closed = false,
}: {
  readonly onRetry: () => void;
  readonly requestId?: string | undefined;
  readonly closed?: boolean;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-160 flex-col items-center justify-center gap-4 px-4 text-center">
      <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
        {closed ? strings.errorScreen.closedTitle : strings.errorScreen.title}
      </h1>
      <p className="text-base text-ink-muted">
        {closed ? strings.errorScreen.closedBody : strings.errorScreen.body}
      </p>
      <Button onClick={onRetry}>{strings.errors.retry}</Button>
      {requestId ? <RequestReference id={requestId} /> : null}
    </main>
  );
}
