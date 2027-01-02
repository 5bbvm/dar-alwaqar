// A session's attendance as it was sent (T2.2), and correcting one student's status (T2.3, screens 7, 8 and 43).
import { centerDate } from '@dar-alwaqar/shared';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import { formatDateTime, formatTime, isolate } from '../../platform/i18n/format.ts';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import type { SessionView, Student } from './session-api.ts';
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

export function Recorded({
  view,
  now,
  limited,
  onCorrect,
}: {
  readonly view: SessionView;
  readonly now: number;
  /** Until 48 hours after the class: the teacher. An admin corrects at any time. */
  readonly limited: boolean;
  readonly onCorrect: (student: Student) => void;
}) {
  const { submittedAt, heldOn, closesAt, students } = view;
  const over = limited && now >= closesAt;
  const last = new Date(closesAt);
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
      <ul className="flex flex-col gap-2">
        {students.map((student) => (
          <li
            key={student.studentId}
            className={`flex min-h-14 items-center gap-2 rounded-card border border-line bg-surface-raised py-1 ps-3 ${over ? 'pe-3' : ''}`}
          >
            <bdi className="min-w-0 flex-1 font-semibold wrap-anywhere">{student.fullName}</bdi>
            <Mark student={student} />
            {over ? null : (
              <Button
                variant="quiet"
                className="shrink-0 px-3"
                aria-label={(student.status === null ? text.completeNamed : text.correctNamed)(
                  isolate(student.fullName),
                )}
                onClick={() => onCorrect(student)}
              >
                {student.status === null ? text.complete : text.correct}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {limited && !over ? (
        <p className="text-sm text-ink-muted">
          {text.until(`${weekdayAndDay(centerDate(closesAt))}، ${formatTime(last)}`)}
        </p>
      ) : null}
    </>
  );
}

function Mark({ student: { status } }: { readonly student: Student }) {
  return (
    <span
      className={`shrink-0 rounded-full border px-3 py-0.5 text-sm ${status === 'absent' || status === null ? 'border-danger text-danger' : 'border-line-strong'}`}
    >
      {status === null ? text.none : text.statuses[status]}
    </span>
  );
}
