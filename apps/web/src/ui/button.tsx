// Button (T0.7 design §6): primary, secondary and quiet variants, and danger for an action that
// cannot be undone (T0.7b design 4.7); dangerOutline opens the question before one (T1.3a). At least 44×44 (D-063). A
// disabled or busy button keeps focus and its width: it is aria-disabled and ignores activation.
import type { ButtonHTMLAttributes, MouseEvent, ReactNode } from 'react';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger' | 'dangerOutline';

const VARIANTS: Record<ButtonVariant, string> = {
  primary:
    'bg-primary text-primary-ink active:brightness-90 aria-disabled:bg-primary-waiting aria-disabled:active:brightness-100',
  secondary:
    'border border-line-strong bg-surface-raised text-ink active:bg-surface aria-disabled:text-ink-muted',
  quiet: 'text-primary underline-offset-4 hover:underline aria-disabled:text-ink-muted',
  danger:
    'bg-danger text-primary-ink active:brightness-90 aria-disabled:bg-ink-muted aria-disabled:active:brightness-100',
  dangerOutline:
    'border border-danger bg-surface-raised text-danger active:bg-surface aria-disabled:text-ink-muted',
};

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'disabled' | 'children'> {
  readonly variant?: ButtonVariant;
  readonly disabled?: boolean;
  /** Shows the busy label and blocks activation; the width is kept (design §6). */
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly block?: boolean;
  readonly children: ReactNode;
}

export function Button({
  variant = 'primary',
  disabled = false,
  busy = false,
  busyLabel,
  block = false,
  type = 'button',
  className = '',
  onClick,
  children,
  ...props
}: ButtonProps) {
  const inactive = disabled || busy;
  return (
    <button
      {...props}
      type={type}
      aria-disabled={inactive || undefined}
      aria-busy={busy || undefined}
      onClick={(event: MouseEvent<HTMLButtonElement>) => {
        if (inactive) {
          event.preventDefault();
          return;
        }
        onClick?.(event);
      }}
      className={`relative inline-flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-card px-5 text-base font-semibold transition-[filter,background-color] duration-(--duration-state) aria-disabled:cursor-not-allowed ${VARIANTS[variant]} ${block ? 'w-full' : ''} ${className}`}
    >
      <span className={busy ? 'invisible' : undefined}>{children}</span>
      {busy ? (
        <span className="absolute inset-0 flex items-center justify-center gap-2">
          <span
            aria-hidden="true"
            className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
          />
          {busyLabel}
        </span>
      ) : null}
    </button>
  );
}
