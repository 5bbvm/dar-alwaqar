// A session's attendance as it was sent (T2.2), and correcting one student's status (T2.3, screens 7, 8 and 43). Who attended
// can be evaluated from here (T2.4, screen 5).
import { centerDate } from '@dar-alwaqar/shared';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import { formatDateTime, formatTime, isolate } from '../../platform/i18n/format.ts';
import { Link } from '../../platform/router/react.tsx';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { attended, type SessionView, type Student } from './session-api.ts';
import { attendanceStrings as text } from './strings.ts';

/** Why the page has no list to send. */
export function Closed({
  view,
  now,
  limited,
}: {
  readonly view: SessionView;
  readonly now: number;
  /** As in `Recorded`: the time is never over for an admin. */
  readonly limited: boolean;
}) {
  const { state, startsMinute, opensAt, closesAt } = view;
  const reason =
    state === 'cancelled'
      ? text.cancelledLong
      : now < opensAt
        ? text.starts(formatMinute(startsMinute))
        : limited && now >= closesAt
          ? text.overLong
          : text.nobody;
  return <p>{reason}</p>;
}

interface RecordedProps {
  readonly view: SessionView;
  readonly now: number;
  /** Until 48 hours after the class: the teacher. An admin corrects at any time. */
  readonly limited: boolean;
  readonly onCorrect: (student: Student) => void;
  /** Where one student is evaluated (T2.4, screen 5). */
  readonly pathTo: (studentId: string) => string;
}

export function Recorded({ view, now, limited, onCorrect, pathTo }: RecordedProps) {
  const { submittedAt, heldOn, closesAt, students } = view;
  const over = limited && now >= closesAt;
  const last = new Date(closesAt);
  const here = students.filter(attended);
  const without = students.filter(({ status }) => status === null);
  const away = students.filter((one) => one.status !== null && !attended(one));
  const rows = (some: readonly Student[]) => (
    <ul className="flex flex-col gap-2">
      {some.map((student) => (
        <Row
          key={student.studentId}
          student={student}
          over={over}
          onCorrect={onCorrect}
          pathTo={pathTo}
        />
      ))}
    </ul>
  );
  return (
    <>
      {over ? <InlineAlert tone="info">{text.closed}</InlineAlert> : null}
      {submittedAt === null ? null : (
        <p className="text-sm text-ink-muted">
          {text.sentAt(
            centerDate(submittedAt) === heldOn
              ? formatTime(new Date(submittedAt))
              : formatDateTime(new Date(submittedAt)),
          )}
        </p>
      )}
      {here.length === 0 ? null : (
        <section aria-labelledby="evaluation" className="flex flex-col gap-2">
          <div className="flex items-baseline justify-between gap-3">
            <h2 id="evaluation" className="text-lg font-semibold">
              {text.evaluation}
            </h2>
            <span className="text-sm text-ink-muted">
              {text.evaluatedOf(
                here.filter((one) => one.evaluationVersion !== null).length,
                here.length,
              )}
            </span>
          </div>
          {rows(here)}
        </section>
      )}
      {without.length === 0 ? null : (
        <section aria-labelledby="without" className="flex flex-col gap-2">
          <h2 id="without" className="text-lg font-semibold">
            {text.none}
          </h2>
          {rows(without)}
        </section>
      )}
      {away.length === 0 ? null : (
        <section aria-labelledby="away" className="flex flex-col gap-2">
          <h2 id="away" className="text-lg font-semibold">
            {text.notHere}
          </h2>
          {rows(away)}
        </section>
      )}
      {limited && !over ? (
        <p className="text-sm text-ink-muted">
          {text.until(`${weekdayAndDay(centerDate(closesAt))}، ${formatTime(last)}`)}
        </p>
      ) : null}
    </>
  );
}

/** The name, what is known, and what can be done. */
function Row({
  student,
  over,
  onCorrect,
  pathTo,
}: {
  readonly student: Student;
  readonly over: boolean;
} & Pick<RecordedProps, 'onCorrect' | 'pathTo'>) {
  const { studentId, fullName, status, evaluationVersion } = student;
  const name = isolate(fullName);
  const evaluated = evaluationVersion !== null;
  const [words, named] = over
    ? [text.showEvaluation, text.showNamed]
    : evaluated
      ? [text.change, text.changeNamed]
      : [text.evaluate, text.evaluateNamed];
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-1 rounded-card border border-line bg-surface-raised px-3 py-1">
      <bdi className="min-w-28 flex-1 font-semibold wrap-anywhere">{fullName}</bdi>
      <span className="flex items-center gap-1">
        {status === 'present' && !over ? null : <Status status={status} />}
        {evaluated ? (
          <span className={`${PILL} border-primary text-primary`}>{text.evaluated}</span>
        ) : null}
        {attended(student) && (evaluated || !over) ? (
          <Link
            to={pathTo(studentId)}
            aria-label={named(name)}
            className="inline-flex min-h-11 min-w-11 items-center justify-center px-2 font-semibold text-primary underline-offset-4 hover:underline"
          >
            {words}
          </Link>
        ) : null}
        {over ? null : (
          <Button
            variant="quiet"
            className="px-2"
            aria-label={(status === null ? text.completeNamed : text.correctNamed)(name)}
            onClick={() => onCorrect(student)}
          >
            {status === null ? text.complete : text.correct}
          </Button>
        )}
      </span>
    </li>
  );
}

const PILL = 'shrink-0 rounded-full border px-3 py-0.5 text-sm';

function Status({ status }: Pick<Student, 'status'>) {
  return (
    <span
      className={`${PILL} ${status === 'absent' || status === null ? 'border-danger text-danger' : 'border-line-strong'}`}
    >
      {status === null ? text.none : text.statuses[status]}
    </span>
  );
}
