// One session's attendance (T2.2, screens 2 to 4): everyone is present, the teacher taps the exceptions and
// confirms. What was sent is shown in its place. The names stay in memory only.
import { centerDate } from '@dar-alwaqar/shared';
import { useCallback, useEffect, useState } from 'react';
import { failureMessage, LoadFailure, MessageAlert } from '../../features/shell/failure.tsx';
import { LazySheet } from '../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../features/shell/page-title.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import { formatDateTime, formatTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Link } from '../../platform/router/react.tsx';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import { useToast } from '../../ui/toast.tsx';
import {
  type Chosen,
  EXCEPTIONS,
  nameList,
  onList,
  summary,
  toExceptions,
  toggled,
} from './choices.ts';
import { loadSendSheet, prepareSheets } from './load.ts';
import type { PageProps } from './pages.tsx';
import { useClock, useRead } from './read.ts';
import {
  type Exception,
  readSession,
  type SessionAt,
  type SessionView,
  type Student,
  sendAttendance,
} from './sessions-api.ts';
import { sessionStrings as text } from './strings.ts';

/** What the page says above the list after an answer. */
type Notice =
  | { readonly kind: 'offline' }
  | { readonly kind: 'failed'; readonly message: ShellMessage }
  | { readonly kind: 'by-another' }
  | { readonly kind: 'changed'; readonly joined: string; readonly left: string };

const names = (students: readonly Student[], without: readonly Student[]): string =>
  nameList(
    students
      .filter(({ studentId }) => !without.some((other) => other.studentId === studentId))
      .map(({ fullName }) => fullName),
  );

export function SessionPage({
  api,
  at,
  unsent,
  onChunkFailure,
}: PageProps & { readonly at: SessionAt }) {
  const read = useCallback(() => readSession(api, at), [api, at]);
  const { state, reload, show } = useRead(read);
  const time = useClock();
  const toast = useToast();
  const [picked, setPicked] = useState<Chosen>(new Map());
  const [notice, setNotice] = useState<Notice | null>(null);
  const [asking, setAsking] = useState(false);
  const [sending, setSending] = useState(false);
  const view = state.status === 'ready' ? state.data : null;
  const pageRef = useKeptFocus(view);

  useEffect(prepareSheets, []);

  const open = view !== null && view.rosterHash !== null;
  const chosen = view === null ? picked : onList(view.students, picked);
  const risky = (view === null || open) && (chosen.size > 0 || sending);
  const [back] = useState<{ current: () => boolean }>({ current: () => false });
  useEffect(() => {
    // Back closes the page's own question first, and does nothing while the answer is on its way.
    back.current = () => {
      if (asking && !sending) setAsking(false);
      return asking || sending;
    };
  }, [back, asking, sending]);
  useEffect(() => {
    if (!risky) return;
    unsent.set({ onBack: () => back.current() });
    return () => unsent.set(null);
  }, [risky, unsent, back]);

  // Opened before the start: the list comes when the session begins.
  const now = time + (view?.aheadMs ?? 0);
  const begun =
    view !== null && view.state === 'open' && view.now < view.opensAt && view.opensAt <= now;
  useEffect(() => {
    if (begun) void reload();
  }, [begun, reload]);

  const choose = (studentId: string, status: Exception): void => {
    setPicked(toggled(chosen, studentId, status));
    // What was confirmed is no longer what would be sent.
    if (notice?.kind === 'offline') setNotice(null);
  };

  const send = async (): Promise<void> => {
    if (view === null || view.rosterHash === null) return;
    setSending(true);
    setNotice(null);
    const result = await sendAttendance(api, at, {
      rosterHash: view.rosterHash,
      exceptions: toExceptions(chosen),
    });
    if (result.ok) {
      setPicked(new Map());
      show(result.data);
      toast(text.done);
    } else setNotice(await explain(result.failure, view));
    setSending(false);
    setAsking(false);
  };

  /** Reads the session again when the refusal means the page is out of date. */
  const explain = async (
    failure: Parameters<typeof failureMessage>[0],
    before: SessionView,
  ): Promise<Notice | null> => {
    if (failure.kind === 'network') return { kind: 'offline' };
    const failed: Notice = { kind: 'failed', message: failureMessage(failure) };
    switch (failure.code) {
      case 'roster_changed': {
        const after = await reload();
        // Null: the page says why the list did not come. Not open any more: the page shows that.
        if (after === null || after.rosterHash === null) return null;
        return {
          kind: 'changed',
          joined: names(after.students, before.students),
          left: names(before.students, after.students),
        };
      }
      case 'session_submitted': {
        const after = await reload();
        return after?.state === 'submitted' ? { kind: 'by-another' } : null;
      }
      case 'session_not_open':
      case 'not_found':
      case 'stale_version': {
        const after = await reload();
        return after !== null && after.rosterHash !== null ? failed : null;
      }
      default:
        return failed;
    }
  };

  if (state.status === 'loading') return <Skeleton />;
  if (view === null) {
    return (
      <div className="flex flex-col gap-4">
        <PageTitle>{text.title}</PageTitle>
        {state.status === 'failed' ? (
          <LoadFailure message={state.message} onRetry={() => void reload()} />
        ) : null}
        <BackLink />
      </div>
    );
  }
  return (
    <div ref={pageRef} className="flex flex-col gap-3">
      <div>
        <PageTitle>{text.attendanceOf(isolate(view.sectionName))}</PageTitle>
        <p className="text-sm text-ink-muted">
          {weekdayAndDay(view.heldOn)} ·{' '}
          {text.between(formatMinute(view.startsMinute), formatMinute(view.endsMinute))}
        </p>
      </div>
      {notice === null ? null : <NoticeLine notice={notice} />}
      {open ? (
        <>
          <p className="text-sm text-ink-muted">{text.hint}</p>
          <ul className="flex flex-col gap-2">
            {view.students.map((student) => (
              <Row
                key={student.studentId}
                student={student}
                status={chosen.get(student.studentId)}
                onChoose={choose}
              />
            ))}
          </ul>
          <SendBar
            summary={summary(view.students, chosen)}
            retry={notice?.kind === 'offline'}
            busy={sending && !asking}
            onSend={() => {
              // The same choices were confirmed before the connection failed.
              if (notice?.kind === 'offline') void send();
              else setAsking(true);
            }}
          />
        </>
      ) : (
        <>
          <Settled view={view} now={now} />
          <BackLink />
        </>
      )}
      {asking && open ? (
        <LazySheet
          load={loadSendSheet}
          sheetProps={{
            students: view.students,
            chosen,
            busy: sending,
            onSend: () => void send(),
            onBack: () => setAsking(false),
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAsking(false);
            setNotice({ kind: 'failed', message: { text: strings.errorScreen.title } });
          }}
        />
      ) : null}
    </div>
  );
}

function BackLink() {
  return (
    <Link
      to="/"
      className="inline-flex min-h-11 items-center self-start font-semibold text-primary"
    >
      {text.back}
    </Link>
  );
}

function NoticeLine({ notice }: { readonly notice: Notice }) {
  switch (notice.kind) {
    case 'offline':
      return <InlineAlert tone="error">{text.offline}</InlineAlert>;
    case 'failed':
      return <MessageAlert message={notice.message} />;
    case 'by-another':
      return <InlineAlert tone="info">{text.byAnother}</InlineAlert>;
    case 'changed':
      return (
        <InlineAlert tone="error">
          {text.listChanged}
          {notice.joined === '' ? null : (
            <span className="block wrap-anywhere">{text.joined(notice.joined)}</span>
          )}
          {notice.left === '' ? null : (
            <span className="block wrap-anywhere">{text.left(notice.left)}</span>
          )}
        </InlineAlert>
      );
  }
}

// The chosen ones keep their width, so no other choice moves under the finger.
const CHIP =
  'min-h-11 min-w-11 scroll-mb-40 rounded-full border border-line-strong px-3 text-sm aria-pressed:text-primary-ink';
const TONE: Record<Exception, string> = {
  absent: 'aria-pressed:border-danger aria-pressed:bg-danger',
  late: 'aria-pressed:border-primary aria-pressed:bg-primary',
  excused: 'aria-pressed:border-primary aria-pressed:bg-primary',
};

function Row({
  student: { studentId, fullName },
  status,
  onChoose,
}: {
  readonly student: Student;
  readonly status: Exception | undefined;
  readonly onChoose: (studentId: string, status: Exception) => void;
}) {
  const nameId = `student-${studentId}`;
  return (
    <li className="rounded-card border border-line bg-surface-raised px-3 py-1.5">
      <fieldset aria-labelledby={nameId} className="flex flex-wrap items-center gap-2">
        <bdi id={nameId} className="min-w-28 flex-1 font-semibold wrap-anywhere">
          {fullName}
        </bdi>
        <span className="flex gap-1">
          {EXCEPTIONS.map((one) => (
            <button
              key={one}
              type="button"
              aria-pressed={status === one}
              onClick={() => onChoose(studentId, one)}
              className={`${CHIP} ${TONE[one]}`}
            >
              {text.statuses[one]}
            </button>
          ))}
        </span>
      </fieldset>
    </li>
  );
}

/** Stays above the tabs, so sending never needs a scroll. */
function SendBar({
  summary: words,
  retry,
  busy,
  onSend,
}: {
  readonly summary: string;
  readonly retry: boolean;
  readonly busy: boolean;
  readonly onSend: () => void;
}) {
  const label = retry ? strings.errors.retry : text.send;
  return (
    <div className="sticky bottom-[calc(3rem+env(safe-area-inset-bottom))] z-10 -mx-4 flex items-center justify-between gap-3 border-t border-line bg-surface px-4 py-2 lg:bottom-0">
      <p role="status" className="min-w-0 text-sm">
        {words}
      </p>
      <Button busy={busy} busyLabel={label} onClick={onSend} className="shrink-0">
        {label}
      </Button>
    </div>
  );
}

/** What was sent, or why nothing can be. */
function Settled({ view, now }: { readonly view: SessionView; readonly now: number }) {
  const { state, submittedAt, heldOn, startsMinute, opensAt, closesAt, students } = view;
  if (state === 'submitted') {
    return (
      <>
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
          {students.map(({ studentId, fullName, status }) => (
            <li
              key={studentId}
              className="flex min-h-11 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
            >
              <bdi className="min-w-0 font-semibold wrap-anywhere">{fullName}</bdi>
              {status === null ? null : (
                <span
                  className={`shrink-0 rounded-full border px-3 py-0.5 text-sm ${status === 'absent' ? 'border-danger text-danger' : 'border-line-strong'}`}
                >
                  {text.statuses[status]}
                </span>
              )}
            </li>
          ))}
        </ul>
      </>
    );
  }
  const reason =
    state === 'cancelled'
      ? text.cancelledLong
      : now < opensAt
        ? text.starts(formatMinute(startsMinute))
        : now >= closesAt
          ? text.overLong
          : text.nobody;
  return <p>{reason}</p>;
}
