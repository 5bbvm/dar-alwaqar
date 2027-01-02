// The sessions whose attendance is missing, on the admin's home (T2.3, screen 16): those of the last 14 days, and
// the older ones when asked for. It comes with a request of its own, beside the home's numbers.
import { useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { formatMinute, weekdayAndDay } from '../../../platform/i18n/days.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useRead } from '../queries.tsx';
import { type Missing, type MissingSession, readMissing, sessionPath } from './attendance-api.ts';
import { pastStrings as text } from './strings.ts';

type Reads = { readonly api: Pick<Api, 'request'> };

/** Asked for by the home, once, so it is on its way while the numbers are. */
export const useMissing = (api: Reads['api']) =>
  useRead<Missing>('missing', () => readMissing(api, 'recent'));

export function MissingAttendance({
  api,
  state,
  reload,
}: Reads & Pick<ReturnType<typeof useMissing>, 'state' | 'reload'>) {
  const [all, setAll] = useState(false);
  const partRef = useKeptFocus(state.status === 'ready' ? state.data : null, 'h2');
  // No heading that goes away again.
  if (state.status === 'loading') return null;
  if (state.status === 'ready' && state.data.sessions.length === 0 && state.data.older === 0) {
    return null;
  }
  return (
    <section ref={partRef} aria-labelledby="missing" className="flex flex-col gap-2">
      <h2 id="missing" tabIndex={-1} className="text-lg font-semibold outline-none">
        {text.missing}
      </h2>
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      ) : null}
      {state.status === 'ready' ? (
        <>
          <Sessions sessions={state.data.sessions} />
          {state.data.older === 0 ? null : all ? (
            <Older api={api} />
          ) : (
            <Button variant="quiet" className="self-start px-0" onClick={() => setAll(true)}>
              {text.older(state.data.older)}
            </Button>
          )}
        </>
      ) : null}
    </section>
  );
}

function Older({ api }: Reads) {
  const { state, reload } = useRead<Missing>('missing-older', () => readMissing(api, 'older'));
  const ready = state.status === 'ready' ? state.data : null;
  // The button that asked is gone.
  const partRef = useKeptFocus(ready, 'h3');
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return <LoadFailure message={state.message} onRetry={() => void reload()} />;
  }
  return (
    <div ref={partRef} className="flex flex-col gap-2">
      <h3 tabIndex={-1} className="font-semibold outline-none">
        {text.older(state.data.older)}
      </h3>
      {state.data.sessions.length < state.data.older ? (
        <p className="text-sm text-ink-muted">{text.newestOnly(state.data.sessions.length)}</p>
      ) : null}
      <Sessions sessions={state.data.sessions} />
    </div>
  );
}

function Sessions({ sessions }: { readonly sessions: readonly MissingSession[] }) {
  if (sessions.length === 0) return null;
  return (
    <ul className="flex flex-col gap-2">
      {sessions.map((session) => (
        <li key={sessionPath(session)}>
          <Link
            to={sessionPath(session)}
            className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
          >
            <span className="min-w-0">
              <bdi className="block font-semibold wrap-anywhere">{session.sectionName}</bdi>
              <span className="block text-sm text-ink-muted">
                {`${weekdayAndDay(session.heldOn)}، ${formatMinute(session.startsMinute)}`}
                {session.withoutStatus === 0
                  ? null
                  : ` · ${text.withoutStatus(session.withoutStatus)}`}
              </span>
            </span>
            <span className="shrink-0 font-semibold text-primary">
              {session.withoutStatus === 0 ? text.record : text.complete}
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}
