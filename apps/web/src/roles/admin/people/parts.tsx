// Small parts the people pages share (T1.3a).
import type { ReactNode } from 'react';
import { isolate } from '../../../platform/i18n/format.ts';
import type { ChosenParent } from './people-api.ts';
import { peopleStrings } from './strings.ts';

/** A login code in two groups, as people read it out and type it. */
const groupedCode = (code: string): string => code.replace(/(.{4})(?=.)/g, '$1 ');

/** Read out digit by digit. */
export function CodeDigits({ code }: { readonly code: string }) {
  return (
    <>
      <span aria-hidden="true">{groupedCode(code)}</span>
      <span className="sr-only">{[...code].join(' ')}</span>
    </>
  );
}

/** One choice of several: its state is announced, and shown by more than colour (WCAG 1.4.1). */
export function Chip({
  on,
  disabled = false,
  onClick,
  children,
}: {
  readonly on: boolean;
  readonly disabled?: boolean;
  readonly onClick: () => void;
  readonly children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      onClick={onClick}
      className="min-h-11 min-w-11 rounded-full border border-line-strong bg-surface-raised px-4 text-sm aria-pressed:border-primary aria-pressed:bg-primary aria-pressed:font-semibold aria-pressed:text-primary-ink"
    >
      {children}
    </button>
  );
}

/** What needs attention about an account; nothing for one in ordinary use, or for no account. */
export function AccountPill({
  account,
  withoutPush = false,
}: {
  readonly account: { readonly status: string; readonly awaitingFirstSignIn: boolean } | null;
  /** In the list of parents: one the centre's notifications do not reach. */
  readonly withoutPush?: boolean | undefined;
}) {
  if (account === null) return null;
  const disabled = account.status === 'disabled';
  if (!disabled && !account.awaitingFirstSignIn && !withoutPush) return null;
  return (
    <span
      className={`shrink-0 rounded-full border px-3 py-0.5 text-sm ${disabled ? 'border-danger text-danger' : 'border-line-strong text-ink-muted'}`}
    >
      {disabled
        ? peopleStrings.disabled
        : account.awaitingFirstSignIn
          ? peopleStrings.awaiting
          : peopleStrings.withoutPush}
    </span>
  );
}

/** A parent as chosen: the name, and the children that tell two parents of one name apart. */
export function ParentName({ parent }: { readonly parent: ChosenParent }) {
  return (
    <span className="block min-w-0">
      <bdi className="block font-semibold wrap-anywhere">{parent.fullName}</bdi>
      <Children names={parent.children} />
    </span>
  );
}

/** A parent's children under the name, each in its own direction. */
export function Children({ names }: { readonly names: readonly string[] }) {
  if (names.length === 0) return null;
  return (
    <span className="block text-sm text-ink-muted wrap-anywhere">
      {names.map(isolate).join('، ')}
    </span>
  );
}
