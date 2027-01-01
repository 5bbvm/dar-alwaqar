// One session's attendance (T2.2, screens 2 to 4): everyone is present, the teacher taps the exceptions and
// confirms. What was sent is shown in its place. The names stay in memory only.
import { centerDate } from '@dar-alwaqar/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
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
  | { readonly kind: 'recorded' }
  | { readonly kind: 'changed' };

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
  /** The list as it was when the server refused it: whoever joined since is named until it is sent. */
  const [refused, setRefused] = useState<readonly Student[] | null>(null);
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
    unsent.set(risky ? { onBack: () => back.current(), sending } : null);
  }, [risky, sending, unsent, back]);
  useEffect(() => () => unsent.set(null), [unsent]);

  // Opened before the start: the list comes when the session begins.
  const now = time + (view?.aheadMs ?? 0);
  const begun =
    view !== null && view.state === 'open' && view.now < view.opensAt && view.opensAt <= now;
  useEffect(() => {
    if (begun) void reload();
  }, [begun, reload]);

  const joined = view === null || refused === null ? '' : names(view.students, refused);
  const gone = view === null || refused === null ? '' : names(refused, view.students);

  const choose = (studentId: string, status: Exception): void => {
    // What is on its way stays what the page shows.
    if (sending) return;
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
      setRefused(null);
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
        setRefused((first) => first ?? before.students);
        const after = await reload();
        // Null: the page says why the list did not come, and this once it does. Not open any more: the page
        // shows that.
        return after !== null && after.rosterHash === null ? null : { kind: 'changed' };
      }
      case 'session_submitted': {
        const after = await reload();
        return after?.state === 'submitted' ? { kind: 'recorded' } : null;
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
      {notice === null ? null : <NoticeLine notice={notice} joined={joined} gone={gone} />}
      {open ? (
        <>
          <p className="text-sm text-ink-muted">{text.hint}</p>
          <ul className="flex flex-col gap-2">
            {view.students.map((student) => (
              <Row
                key={student.studentId}
                student={student}
                status={chosen.get(student.studentId)}
                waiting={sending}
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
            joined,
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

interface NoticeProps {
  readonly notice: Notice;
  readonly joined: string;
  readonly gone: string;
}

/** Above the list, while the send button stays below it: the answer takes the focus, and the page goes there. */
function NoticeLine(props: NoticeProps) {
  const ref = useRef<HTMLDivElement>(null);
  const { notice } = props;
  // biome-ignore lint/correctness/useExhaustiveDependencies: every new answer, also of the same kind
  useEffect(() => {
    // After the closing question has given the focus back.
    const timer = setTimeout(() => {
      ref.current?.focus({ preventScroll: true });
      ref.current?.scrollIntoView({ block: 'center' });
    }, 0);
    return () => clearTimeout(timer);
  }, [notice]);
  return (
    <div ref={ref} tabIndex={-1} className="outline-none">
      <NoticeText {...props} />
    </div>
  );
}

function NoticeText({ notice, joined, gone }: NoticeProps) {
  switch (notice.kind) {
    case 'offline':
      return <InlineAlert tone="error">{text.offline}</InlineAlert>;
    case 'failed':
      return <MessageAlert message={notice.message} />;
    case 'recorded':
      return <InlineAlert tone="info">{text.recorded}</InlineAlert>;
    case 'changed':
      return (
        <InlineAlert tone="error">
          {text.listChanged}
          {joined === '' ? null : (
            <span className="block wrap-anywhere">{text.joined(joined)}</span>
          )}
          {gone === '' ? null : <span className="block wrap-anywhere">{text.gone(gone)}</span>}
        </InlineAlert>
      );
  }
}

// The chosen ones keep their width, so no other choice moves under the finger.
const CHIP =
  'min-h-11 min-w-11 scroll-mb-40 rounded-full border border-line-strong px-3 text-sm aria-pressed:text-primary-ink aria-disabled:cursor-not-allowed';
const TONE: Record<Exception, string> = {
  absent: 'aria-pressed:border-danger aria-pressed:bg-danger',
  late: 'aria-pressed:border-primary aria-pressed:bg-primary',
  excused: 'aria-pressed:border-primary aria-pressed:bg-primary',
};

function Row({
  student: { studentId, fullName },
  status,
  waiting,
  onChoose,
}: {
  readonly student: Student;
  readonly status: Exception | undefined;
  /** The choices are on their way. The focus stays, as on a busy button. */
  readonly waiting: boolean;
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
              aria-disabled={waiting || undefined}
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
