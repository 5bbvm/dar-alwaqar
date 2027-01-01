// Today's sessions, and the earlier ones that wait for their attendance (T2.2, screen 1).
import { centerDate } from '@dar-alwaqar/shared';
import { type ReactNode, useCallback, useEffect, useState } from 'react';
import { loadNotHeldSheet } from '../../features/attendance/load.ts';
import { useClock, useRead } from '../../features/attendance/read.ts';
import { failureMessage, LoadFailure } from '../../features/shell/failure.tsx';
import { LazySheet } from '../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../features/shell/page-title.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import { formatMinute, weekdayAndDay } from '../../platform/i18n/days.ts';
import { isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Link } from '../../platform/router/react.tsx';
import { Button } from '../../ui/button.tsx';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { PageProps } from './pages.tsx';
import { cancelSession, type ListedSession, pathOf, readSessions } from './sessions-api.ts';
import { sessionStrings as text } from './strings.ts';

const HOUR_MS = 3_600_000;
/** Refusals that the fresh list shows by itself: sent, cancelled or too late meanwhile. */
const SHOWN: ReadonlySet<string> = new Set(['session_submitted', 'session_not_open', 'not_found']);
const LINK =
  'inline-flex min-h-11 flex-1 items-center justify-center rounded-card px-4 font-semibold';
const PRIMARY = `${LINK} bg-primary text-primary-ink active:brightness-90`;
const SECONDARY = `${LINK} border border-line-strong bg-surface-raised active:bg-surface`;

/** «شعبة الفجر · الأحد 3 كانون الثاني 2027، 16:00». */
const named = ({ sectionName, heldOn, startsMinute }: ListedSession): string =>
  `${isolate(sectionName)} · ${weekdayAndDay(heldOn)}، ${formatMinute(startsMinute)}`;

export function SessionsPage({ api, onChunkFailure }: PageProps) {
  const read = useCallback(() => readSessions(api), [api]);
  const { state, reload } = useRead(read);
  const time = useClock();
  const [asked, setAsked] = useState<ListedSession | null>(null);
  const [failed, setFailed] = useState<ShellMessage | null>(null);
  const data = state.status === 'ready' ? state.data : null;
  const pageRef = useKeptFocus(data);
  const now = time + (data?.aheadMs ?? 0);

  // An app left open overnight shows the new day.
  const dayOver = data !== null && centerDate(now) > data.day;
  useEffect(() => {
    if (dayOver) void reload();
  }, [dayOver, reload]);

  const notHeld = async (session: ListedSession): Promise<ShellMessage | null> => {
    const result = await cancelSession(api, session);
    if (!result.ok && result.failure.kind === 'network') return failureMessage(result.failure);
    // Refused: the list is out of date, and a fresh one says why, but for a refusal it does not explain.
    const explained =
      result.ok || (result.failure.kind === 'problem' && SHOWN.has(result.failure.code ?? ''));
    setFailed(explained ? null : failureMessage(result.failure));
    setAsked(null);
    await reload();
    return null;
  };

  let content: ReactNode;
  if (state.status === 'loading') content = <Skeleton />;
  else if (state.status === 'failed') {
    content = <LoadFailure message={state.message} onRetry={() => void reload()} />;
  } else {
    const { closure, today, pending, sent } = state.data;
    content = (
      <>
        <section aria-labelledby="today" className="flex flex-col gap-2">
          <h2 id="today" className="text-lg font-semibold">
            {text.today}
          </h2>
          {closure === null ? null : (
            <p className="wrap-anywhere">
              {text.closed} <bdi>{closure}</bdi>
            </p>
          )}
          {closure === null && today.length === 0 ? (
            <p className="text-ink-muted">{text.noSessions}</p>
          ) : null}
          <Cards sessions={today} now={now} onNotHeld={setAsked} />
        </section>
        {pending.length === 0 ? null : (
          <section aria-labelledby="waiting" className="flex flex-col gap-2">
            <h2 id="waiting" className="text-lg font-semibold">
              {text.waiting}
            </h2>
            <Cards sessions={pending} now={now} earlier onNotHeld={setAsked} />
          </section>
        )}
        {sent.length === 0 ? null : (
          <section aria-labelledby="sent" className="flex flex-col gap-2">
            <h2 id="sent" className="text-lg font-semibold">
              {text.sentEarlier}
            </h2>
            <Cards sessions={sent} now={now} earlier />
          </section>
        )}
      </>
    );
  }
  return (
    <div ref={pageRef} className="flex flex-col gap-4">
      <PageTitle>{text.title}</PageTitle>
      {failed === null ? null : <InlineAlert tone="error">{failed.text}</InlineAlert>}
      {content}
      {asked === null ? null : (
        <LazySheet
          load={loadNotHeldSheet}
          sheetProps={{
            session: named(asked),
            onConfirm: () => notHeld(asked),
            onBack: () => setAsked(null),
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAsked(null);
            setFailed({ text: strings.errorScreen.title });
          }}
        />
      )}
    </div>
  );
}

function Cards({
  sessions,
  now,
  earlier = false,
  onNotHeld,
}: {
  readonly sessions: readonly ListedSession[];
  readonly now: number;
  /** Of an earlier day: the day and the time left are shown too. */
  readonly earlier?: boolean;
  readonly onNotHeld?: (session: ListedSession) => void;
}) {
  if (sessions.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {sessions.map((session) => (
        <li
          key={pathOf(session)}
          className="flex flex-col gap-2 rounded-card border border-line bg-surface-raised p-3"
        >
          <div className="flex items-start justify-between gap-2">
            <bdi className="min-w-0 font-semibold wrap-anywhere">{session.sectionName}</bdi>
            <State session={session} now={now} waiting={earlier} />
          </div>
          <p className="text-sm text-ink-muted">
            {earlier ? `${weekdayAndDay(session.heldOn)} · ` : null}
            {text.between(formatMinute(session.startsMinute), formatMinute(session.endsMinute))} ·{' '}
            {text.students(session.students)}
          </p>
          <Actions session={session} now={now} onNotHeld={onNotHeld} />
        </li>
      ))}
    </ul>
  );
}

const isOpen = ({ state, opensAt, closesAt, students }: ListedSession, now: number): boolean =>
  state === 'open' && students > 0 && opensAt <= now && now < closesAt;

function State({
  session,
  now,
  waiting,
}: {
  readonly session: ListedSession;
  readonly now: number;
  readonly waiting: boolean;
}) {
  const { state, opensAt, closesAt, startsMinute, students } = session;
  if (state === 'open' && now < opensAt) {
    return (
      <span className="shrink-0 text-sm text-ink-muted">
        {text.starts(formatMinute(startsMinute))}
      </span>
    );
  }
  if (state === 'open' && students === 0) return null;
  const [words, tone] =
    state === 'cancelled'
      ? [text.cancelled, 'border-line-strong text-ink-muted']
      : state === 'submitted'
        ? [text.sent, 'border-primary text-primary']
        : now >= closesAt
          ? [text.over, 'border-line-strong text-ink-muted']
          : waiting
            ? [text.hoursLeft(Math.floor((closesAt - now) / HOUR_MS)), 'border-danger text-danger']
            : [text.missing, 'border-line-strong'];
  return (
    <span className={`shrink-0 rounded-full border px-3 py-0.5 text-sm ${tone}`}>{words}</span>
  );
}

function Actions({
  session,
  now,
  onNotHeld,
}: {
  readonly session: ListedSession;
  readonly now: number;
  readonly onNotHeld?: ((session: ListedSession) => void) | undefined;
}) {
  const name = named(session);
  if (session.state === 'submitted') {
    return (
      <div className="flex">
        <Link to={pathOf(session)} aria-label={text.showFor(name)} className={SECONDARY}>
          {text.show}
        </Link>
      </div>
    );
  }
  if (!isOpen(session, now)) return null;
  return (
    <div className="flex gap-2">
      <Link to={pathOf(session)} aria-label={text.takeFor(name)} className={PRIMARY}>
        {text.take}
      </Link>
      {onNotHeld === undefined ? null : (
        <Button
          variant="secondary"
          aria-label={text.notHeldFor(name)}
          onClick={() => onNotHeld(session)}
        >
          {text.notHeld}
        </Button>
      )}
    </div>
  );
}
