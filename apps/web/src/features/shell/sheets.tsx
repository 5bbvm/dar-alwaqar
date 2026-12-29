// The account sheet and the role sheet (design V6): separate, so sign-out never sits next to the
// role options. This module and the Dialog behind it load on the first open.
import type { Role } from '@dar-alwaqar/shared';
import { useState } from 'react';
import type { CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import type { SessionAction, ShellMessage } from './types.ts';

function Message({ message }: { readonly message: ShellMessage | null }) {
  if (message === null) return null;
  return (
    <InlineAlert tone="error">
      {message.text}
      {message.requestId ? <RequestReference id={message.requestId} /> : null}
    </InlineAlert>
  );
}

/** The account sheet: who is signed in, and sign-out behind a confirmation (design V6). */
export function AccountSheet({
  user,
  onSignOut,
  onClose,
}: {
  readonly user: CurrentUser;
  readonly onSignOut: SessionAction;
  readonly onClose: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);

  const signOut = async () => {
    setBusy(true);
    setMessage(null);
    const failed = await onSignOut();
    setMessage(failed);
    setBusy(false);
    if (failed === null) onClose();
  };

  return (
    <Sheet
      title={confirming ? strings.shell.signOutConfirm : strings.shell.account}
      onClose={onClose}
      busy={busy}
    >
      {confirming ? (
        <>
          <p className="text-base text-ink-muted">{strings.shell.signOutHint}</p>
          <Message message={message} />
          <div className="flex flex-col gap-2">
            <Button block busy={busy} busyLabel={strings.shell.signOut} onClick={signOut}>
              {strings.shell.signOut}
            </Button>
            <Button
              block
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setConfirming(false);
                setMessage(null);
              }}
            >
              {strings.shell.cancel}
            </Button>
          </div>
        </>
      ) : (
        <>
          <div>
            {user.fullName === null ? null : (
              <p className="text-base font-semibold">
                <bdi>{user.fullName}</bdi>
              </p>
            )}
            <p className="text-sm text-ink-muted">{strings.roles[user.activeRole]}</p>
          </div>
          <Button block variant="secondary" onClick={() => setConfirming(true)}>
            {strings.shell.signOut}
          </Button>
        </>
      )}
    </Sheet>
  );
}

/** The role sheet: the user's other roles; picking one switches and reloads (design §4). */
export function RoleSheet({
  user,
  onSwitchRole,
  onClose,
}: {
  readonly user: CurrentUser;
  readonly onSwitchRole: (role: Role) => Promise<ShellMessage | null>;
  readonly onClose: () => void;
}) {
  const [pending, setPending] = useState<Role | null>(null);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  const others = user.roles.filter((role) => role !== user.activeRole);

  const choose = async (role: Role) => {
    setPending(role);
    setMessage(null);
    const failed = await onSwitchRole(role);
    setMessage(failed);
    setPending(null);
    if (failed === null) onClose();
  };

  return (
    <Sheet title={strings.shell.switchTo} onClose={onClose} busy={pending !== null}>
      <Message message={message} />
      <ul className="flex flex-col gap-2">
        {others.map((role) => (
          <li key={role}>
            <Button
              block
              variant="secondary"
              busy={pending === role}
              busyLabel={strings.roles[role]}
              disabled={pending !== null && pending !== role}
              onClick={() => choose(role)}
            >
              {strings.roles[role]}
            </Button>
          </li>
        ))}
      </ul>
    </Sheet>
  );
}
