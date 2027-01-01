// The questions of the teacher's pages (T2.2, screens 3 and 41), in one chunk of their own.
import { type ReactNode, useState } from 'react';
import { MessageAlert } from '../../features/shell/failure.tsx';
import type { SessionAction, ShellMessage } from '../../features/shell/types.ts';
import { Button } from '../../ui/button.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { type Chosen, summary, whoIs } from './choices.ts';
import type { Student } from './sessions-api.ts';
import { sessionStrings as text } from './strings.ts';

/** One action and the way back. */
function Question({
  title,
  confirm,
  back,
  busy = false,
  message = null,
  onConfirm,
  onBack,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly back: string;
  readonly busy?: boolean;
  readonly message?: ShellMessage | null;
  readonly onConfirm: () => void;
  readonly onBack: () => void;
  readonly children: ReactNode;
}) {
  return (
    <Sheet title={title} onClose={onBack} busy={busy}>
      {children}
      {message === null ? null : <MessageAlert message={message} />}
      <div className="flex flex-col gap-2">
        <Button block busy={busy} busyLabel={confirm} onClick={onConfirm}>
          {confirm}
        </Button>
        <Button block variant="secondary" disabled={busy} onClick={onBack}>
          {back}
        </Button>
      </div>
    </Sheet>
  );
}

export function SendSheet({
  students,
  chosen,
  joined,
  busy,
  onSend,
  onBack,
}: {
  readonly students: readonly Student[];
  readonly chosen: Chosen;
  /** Who came onto the list since it was last sent, or nothing. */
  readonly joined: string;
  readonly busy: boolean;
  readonly onSend: () => void;
  readonly onBack: () => void;
}) {
  return (
    <Question
      title={text.sendTitle}
      confirm={text.send}
      back={text.goBack}
      busy={busy}
      onConfirm={onSend}
      onBack={onBack}
    >
      <p>{summary(students, chosen, true)}</p>
      {joined === '' ? null : <p className="text-sm wrap-anywhere">{text.joined(joined)}</p>}
      {chosen.size === 0 ? null : (
        <ul className="flex flex-col gap-1 text-sm">
          {whoIs(students, chosen).map(({ status, names }) => (
            <li key={status} className="wrap-anywhere">
              <b>{text.statuses[status]}:</b> {names}
            </li>
          ))}
        </ul>
      )}
    </Question>
  );
}

export function NotHeldSheet({
  session,
  onConfirm,
  onBack,
}: {
  /** «شعبة الفجر · الأحد 3 كانون الثاني 2027، 16:00». */
  readonly session: string;
  /** Answers with what went wrong; the sheet is closed from outside when nothing did. */
  readonly onConfirm: SessionAction;
  readonly onBack: () => void;
}) {
  const { busy, message, run } = useAction(onConfirm);
  return (
    <Question
      title={text.notHeldTitle}
      confirm={text.notHeldConfirm}
      back={text.goBack}
      busy={busy}
      message={message}
      onConfirm={run}
      onBack={onBack}
    >
      <p className="wrap-anywhere">{session}</p>
      <p>{text.notHeldBody}</p>
    </Question>
  );
}

export function LeaveSheet({
  onLeave,
  onStay,
}: {
  readonly onLeave: SessionAction;
  readonly onStay: () => void;
}) {
  const { busy, message, run } = useAction(onLeave);
  return (
    <Sheet title={text.leaveTitle} onClose={onStay} busy={busy}>
      <p>{text.leaveBody}</p>
      {message === null ? null : <MessageAlert message={message} />}
      <div className="flex flex-col gap-2">
        <Button block disabled={busy} onClick={onStay}>
          {text.stay}
        </Button>
        <Button block variant="secondary" busy={busy} busyLabel={text.leave} onClick={run}>
          {text.leave}
        </Button>
      </div>
    </Sheet>
  );
}

function useAction(action: SessionAction) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<ShellMessage | null>(null);
  const run = async (): Promise<void> => {
    setBusy(true);
    setMessage(null);
    setMessage(await action());
    setBusy(false);
  };
  return { busy, message, run: () => void run() };
}
