// The questions about a session's attendance (T2.2, T2.3, screens 3, 7, 41 and 43), in one chunk of their own.
import { type ReactNode, useState } from 'react';
import { isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Sheet } from '../../ui/sheet.tsx';
import { MessageAlert } from '../shell/failure.tsx';
import type { SessionAction, ShellMessage } from '../shell/types.ts';
import { type Chosen, summary, whoIs } from './choices.ts';
import type { LeaveQuestion } from './leave-guard.tsx';
import { losesEvaluation, type Status, type Student } from './session-api.ts';
import { attendanceStrings as text } from './strings.ts';

/** One action and the way back. */
function Question({
  title,
  confirm,
  back,
  busy = false,
  disabled = false,
  deletes = false,
  message = null,
  onConfirm,
  onBack,
  children,
}: {
  readonly title: string;
  readonly confirm: string;
  readonly back: string;
  readonly busy?: boolean;
  /** Nothing was chosen that could be confirmed. */
  readonly disabled?: boolean;
  /** Something is deleted that nothing brings back. */
  readonly deletes?: boolean;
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
        <Button
          block
          variant={deletes ? 'danger' : 'primary'}
          busy={busy}
          disabled={disabled}
          busyLabel={confirm}
          onClick={onConfirm}
        >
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

const STATUSES: readonly Status[] = ['present', 'late', 'absent', 'excused'];

/** Another status for one student, or the first one for a student whose enrolment was entered late. */
export function CorrectSheet({
  student: { fullName, status, evaluationVersion },
  onSave,
  onBack,
}: {
  readonly student: Student;
  /** Answers with what went wrong; the sheet is closed from outside when nothing did. */
  readonly onSave: (status: Status) => ReturnType<SessionAction>;
  readonly onBack: () => void;
}) {
  const [picked, setPicked] = useState<Status | null>(status);
  const { busy, message, run } = useAction(async () => (picked === null ? null : onSave(picked)));
  const name = isolate(fullName);
  const deletes = losesEvaluation(evaluationVersion, picked);
  const title = status === null ? text.completeTitle(name) : text.correctNamed(name);
  return (
    <Question
      title={title}
      confirm={status === null ? text.save : deletes ? text.saveAndDelete : text.saveCorrection}
      back={strings.shell.cancel}
      busy={busy}
      disabled={picked === status}
      deletes={deletes}
      message={message}
      onConfirm={run}
      onBack={onBack}
    >
      <p className="text-sm text-ink-muted wrap-anywhere">
        {status === null ? text.enteredLate(name) : text.current(text.statuses[status])}
      </p>
      <fieldset aria-label={title} className="grid grid-cols-2 gap-2">
        {STATUSES.map((one) => (
          <label
            key={one}
            className="flex min-h-11 items-center justify-center rounded-full border border-line-strong px-3 has-checked:border-primary has-checked:bg-primary has-checked:text-primary-ink has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary"
          >
            <input
              type="radio"
              name="status"
              className="sr-only"
              checked={picked === one}
              onChange={() => {
                if (!busy) setPicked(one);
              }}
            />
            {text.statuses[one]}
          </label>
        ))}
      </fieldset>
      {deletes ? <InlineAlert tone="error">{text.evaluationGoes}</InlineAlert> : null}
      <p className="text-sm text-ink-muted">{text.logged}</p>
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
  question = { title: text.leaveTitle, body: text.leaveBody, leave: text.leave },
  onLeave,
  onStay,
}: {
  readonly question?: LeaveQuestion | undefined;
  readonly onLeave: SessionAction;
  readonly onStay: () => void;
}) {
  const { busy, message, run } = useAction(onLeave);
  return (
    <Sheet title={question.title} onClose={onStay} busy={busy}>
      <p>{question.body}</p>
      {message === null ? null : <MessageAlert message={message} />}
      <div className="flex flex-col gap-2">
        <Button block disabled={busy} onClick={onStay}>
          {text.stay}
        </Button>
        <Button block variant="secondary" busy={busy} busyLabel={question.leave} onClick={run}>
          {question.leave}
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
