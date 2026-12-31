// The form in a sheet that saves one change (T1.4, T2.1): its fields, what stopped it, and its button, which
// gives way to the current data after another admin's change.
import type { FormEvent, ReactNode } from 'react';
import { strings } from '../../platform/i18n/strings.ts';
import { Button, type ButtonVariant } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { type AccountEnd, CurrentData, type useChange } from './people/account-sheets.tsx';
import { FlowMessage } from './reauth-flow.tsx';

export function ChangeForm({
  title,
  submit,
  variant = 'primary',
  change: { flow, stale, cancel },
  valid,
  onEnd,
  children,
}: {
  readonly title: string;
  readonly submit: string;
  readonly variant?: ButtonVariant;
  readonly change: ReturnType<typeof useChange>;
  /** Shows what is missing and moves the focus there, or answers that nothing is. */
  readonly valid: () => boolean;
  readonly onEnd: (end: AccountEnd) => void;
  readonly children: (locked: boolean) => ReactNode;
}) {
  const send = (event: FormEvent): void => {
    event.preventDefault();
    if (valid()) void flow.confirm();
  };
  return (
    <Sheet title={title} onClose={cancel} busy={flow.busy}>
      <form noValidate onSubmit={send} className="flex flex-col gap-4">
        {children(flow.busy || stale)}
        <FlowMessage flow={flow} />
        {stale ? (
          <CurrentData onEnd={onEnd} />
        ) : (
          <Button
            block
            type="submit"
            variant={variant}
            busy={flow.busy}
            busyLabel={submit}
            disabled={flow.waiting}
          >
            {submit}
          </Button>
        )}
      </form>
      <Button block variant="secondary" disabled={flow.busy} onClick={cancel}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}
