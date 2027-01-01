// A section's previous sessions (T2.3, screen 42), the latest first: what was recorded, what is missing, and what
// was not held.
import { useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { loadCalendarSheets } from '../calendar/closures-page.tsx';
import { sessionName } from '../calendar/session-words.ts';
import { calendarStrings } from '../calendar/strings.ts';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { useRead, useReload } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import { type PastSession, type PastSessions, readPast, sessionPath } from './attendance-api.ts';
import { pastStrings as text } from './strings.ts';

interface Props {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly sectionId: string;
}
interface Restoring {
  readonly session: PastSession;
  readonly key: string;
}

export function PastPage({
  onChunkFailure,
  ...props
}: Props & { readonly onChunkFailure: () => boolean }) {
  const { api, sectionId } = props;
  const toast = useToast();
  const [restoring, setRestoring] = useState<Restoring | null>(null);
  const reload = useReload(restoring?.key ?? '');
  const end = (how: AccountEnd): void => {
    setRestoring(null);
    if (how === 'closed') return;
    if (how === 'saved') toast(adminStrings.saved);
    reload();
  };
  return (
    <>
      <Part {...props} before={null} onRestore={setRestoring} />
      {restoring === null ? null : (
        <LazySheet
          load={loadCalendarSheets}
          sheetProps={{
            api,
            action: { kind: 'restore' as const, sectionId, session: restoring.session },
            onEnd: end,
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setRestoring(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
    </>
  );
}

/** One answer's sessions, and the older ones below them once they are asked for. The first has the page's title. */
function Part({
  before,
  onRestore,
  ...props
}: Props & {
  readonly before: string | null;
  readonly onRestore: (restoring: Restoring) => void;
}) {
  const { api, sectionId } = props;
  const key = `past:${sectionId}:${before ?? ''}`;
  const { state, reload } = useRead<PastSessions>(key, () => readPast(api, sectionId, before));
  const [more, setMore] = useState(false);
  const first = before === null;
  // The button that asked for these, or that took a session back, is gone: the focus comes here.
  const partRef = useKeptFocus(
    state.status === 'ready' ? state.data : null,
    first ? 'h1' : 'h2',
  );
  const title = first ? (
    <PageTitle>{text.title}</PageTitle>
  ) : (
    <h2 tabIndex={-1} className="sr-only">
      {text.showOlder}
    </h2>
  );
  if (state.status !== 'ready') {
    return (
      <div ref={partRef} className="flex flex-col gap-4">
        {title}
        {state.status === 'loading' ? (
          <Skeleton />
        ) : (
          <LoadFailure message={state.message} onRetry={() => void reload()} />
        )}
      </div>
    );
  }
  const { sectionName, sessions, older } = state.data;
  return (
    <div ref={partRef} className="flex flex-col gap-4">
      {title}
      {first ? (
        <p className="text-ink-muted wrap-anywhere">
          <bdi>{sectionName}</bdi>
        </p>
      ) : null}
      {first && sessions.length === 0 && older === null ? (
        <p className="text-ink-muted">{text.none}</p>
      ) : null}
        {sessions.length === 0 ? null : (
          <ul className="flex flex-col gap-2">
            {sessions.map((session) => (
              <li
                key={`${session.heldOn} ${session.startsMinute}`}
                className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-semibold">{sessionName(session)}</p>
                  <State session={session} />
                </div>
                <Action
                  sectionId={sectionId}
                  session={session}
                  onRestore={() => onRestore({ session, key })}
                />
              </li>
            ))}
          </ul>
        )}
      {older === null ? null : more ? (
        <Part {...props} before={older} onRestore={onRestore} />
      ) : (
        <Button block variant="secondary" onClick={() => setMore(true)}>
          {text.showOlder}
        </Button>
      )}
    </div>
  );
}

const PILL = 'mt-1 inline-block rounded-full border px-3 py-0.5 text-sm';

function State({ session }: { readonly session: PastSession }) {
  const { state, students, withoutStatus, missing } = session;
  if (state === 'cancelled') {
    return <p className={`${PILL} border-line-strong text-ink-muted`}>{text.notHeld}</p>;
  }
  if (missing || withoutStatus > 0) {
    return (
      <p className={`${PILL} border-danger text-danger`}>
        {missing ? text.missing : text.withoutStatus(withoutStatus)}
      </p>
    );
  }
  const counts = (['absent', 'late', 'excused'] as const)
    .filter((status) => session[status] > 0)
    .map((status) => `${text.counts[status]}: ${session[status]}`);
  const words =
    state === 'submitted'
      ? counts.length === 0
        ? text.everyone
        : counts.join(' · ')
      : students === 0
        ? text.nobody
        : text.waiting;
  return <p className="text-sm text-ink-muted">{words}</p>;
}

function Action({
  sectionId,
  session,
  onRestore,
}: {
  readonly sectionId: string;
  readonly session: PastSession;
  readonly onRestore: () => void;
}) {
  const { state, students, withoutStatus } = session;
  const name = sessionName(session);
  if (state === 'cancelled') {
    return (
      <Button
        variant="quiet"
        className="shrink-0 px-3"
        aria-label={calendarStrings.undoNamed(name)}
        onClick={onRestore}
      >
        {calendarStrings.undo}
      </Button>
    );
  }
  if (state === 'open' && students === 0) return null;
  const label = state === 'open' ? text.record : withoutStatus > 0 ? text.complete : text.open;
  return (
    <Link
      to={sessionPath({ sectionId, ...session })}
      aria-label={`${label}: ${name}`}
      className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center px-3 font-semibold text-primary"
    >
      {label}
    </Link>
  );
}
