// Adding people (T1.3a, screens 19 to 23): the choice of whom to add, the form, the slips, and the question
// before leaving slips unprinted. One chunk, so that question never needs the network.
import { useState, useSyncExternalStore } from 'react';
import { MessageAlert } from '../../../features/shell/failure.tsx';
import type { ShellMessage } from '../../../features/shell/types.ts';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { BookOpen, ShieldCheck, User, Users } from '../../../ui/icons.ts';
import { Sheet } from '../../../ui/sheet.tsx';
import type { SlipStore } from '../slips.ts';
import { adminStrings } from '../strings.ts';
import { AddForm } from './add-form.tsx';
import { type NewPerson, type NewPersonKind, newPerson } from './people-api.ts';
import { SlipsPage } from './slips-page.tsx';
import { peopleStrings } from './strings.ts';

const KINDS = [
  { kind: 'student', icon: User },
  { kind: 'parent', icon: Users },
  { kind: 'teacher', icon: BookOpen },
  { kind: 'admin', icon: ShieldCheck },
] as const;

export function KindSheet({
  onChoose,
  onAdmin,
  onClose,
}: {
  readonly onChoose: (person: NewPerson) => void;
  /** An admin is added by a sheet of its own (T1.3c). */
  readonly onAdmin: () => void;
  readonly onClose: () => void;
}) {
  return (
    <Sheet title={peopleStrings.add} onClose={onClose}>
      <ul className="flex flex-col gap-2">
        {KINDS.map(({ kind, icon }) => (
          <li key={kind}>
            <button
              type="button"
              onClick={() => (kind === 'admin' ? onAdmin() : onChoose(newPerson(kind)))}
              className="flex min-h-14 w-full items-center gap-3 rounded-card border border-line bg-surface-raised px-3 py-2 text-start"
            >
              <span className="text-primary">
                <Icon icon={icon} />
              </span>
              <span>
                <span className="block font-semibold">{adminStrings.roleNames[kind]}</span>
                <span className="block text-sm text-ink-muted">
                  {kind === 'student'
                    ? peopleStrings.studentHint
                    : kind === 'admin'
                      ? peopleStrings.adminHint
                      : peopleStrings.kindHint}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      <Button block variant="secondary" onClick={onClose}>
        {strings.shell.cancel}
      </Button>
    </Sheet>
  );
}

export default function AddFlow({
  api,
  slips,
  person,
  onPerson,
  onStudentSaved,
  onAdmin,
  onDone,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly slips: SlipStore;
  /** Who is being added; null shows the slips. */
  readonly person: NewPerson | null;
  readonly onPerson: (person: NewPerson | null) => void;
  readonly onStudentSaved: () => void;
  readonly onAdmin: () => void;
  readonly onDone: () => void;
}) {
  const { slips: made } = useSyncExternalStore(slips.subscribe, slips.get);
  const [choosing, setChoosing] = useState(false);
  if (person !== null) {
    return (
      <AddForm
        // Another person is another form, with its own ID.
        key={person.personId}
        api={api}
        slips={slips}
        person={person}
        onSaved={(kind: NewPersonKind) => {
          // An answer that comes after the admin left this form changes nothing on the page they are on.
          if (slips.get().person?.personId !== person.personId) return;
          if (kind === 'student') onStudentSaved();
          else onPerson(null);
        }}
      />
    );
  }
  return (
    <>
      <SlipsPage
        slips={made}
        onPrinted={slips.markPrinted}
        onAdd={() => setChoosing(true)}
        onAddChild={(parent) => onPerson(newPerson('student', [{ ...parent, children: [] }]))}
        onDone={onDone}
      />
      {choosing ? (
        <KindSheet
          onChoose={(next) => {
            setChoosing(false);
            onPerson(next);
          }}
          onAdmin={() => {
            setChoosing(false);
            onAdmin();
          }}
          onClose={() => setChoosing(false)}
        />
      ) : null}
    </>
  );
}

/** Screen 23. `onLeave` answers only when it failed, with the message to show. */
export function LeaveSheet({
  count,
  onLeave,
  onStay,
}: {
  readonly count: number;
  readonly onLeave: () => Promise<ShellMessage | null>;
  readonly onStay: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  const leave = async () => {
    setBusy(true);
    setMessage(null);
    setMessage(await onLeave());
    setBusy(false);
  };
  return (
    <Sheet title={peopleStrings.leaveTitle} onClose={onStay} busy={busy}>
      <p>{peopleStrings.leaveBody(count)}</p>
      {message === null ? null : <MessageAlert message={message} />}
      <div className="flex flex-col gap-2">
        <Button block disabled={busy} onClick={onStay}>
          {peopleStrings.backToSlips}
        </Button>
        <Button
          block
          variant="secondary"
          busy={busy}
          busyLabel={peopleStrings.leave}
          onClick={() => void leave()}
        >
          {peopleStrings.leave}
        </Button>
      </div>
    </Sheet>
  );
}
