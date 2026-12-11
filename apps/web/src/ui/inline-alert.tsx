// Inline alert (T0.7 design §6, V4): form-level messages. An error is a role="alert" region, so it
// is announced once while focus stays where it is.
import type { ReactNode } from 'react';

export type AlertTone = 'error' | 'info' | 'success';

const TONES: Record<AlertTone, string> = {
  error: 'border-danger text-danger',
  info: 'border-line-strong text-ink',
  success: 'border-primary text-primary',
};

export function InlineAlert({
  tone,
  children,
}: {
  readonly tone: AlertTone;
  readonly children: ReactNode;
}) {
  return (
    <div
      role={tone === 'error' ? 'alert' : 'status'}
      className={`rounded-card border-s-4 bg-surface-raised px-3 py-2 text-sm ${TONES[tone]}`}
    >
      {children}
    </div>
  );
}
