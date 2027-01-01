// The admin's home (T1.5, screen 16): the center's numbers, the students in no section and today's sessions, from
// one request, and the missing attendance from another (T2.3). In the layout's own chunk: it is the first page an admin sees.
import { centerTime } from '@dar-alwaqar/shared';
import { useEffect } from 'react';
import { timed } from '../../../features/attendance/session-api.ts';
import { MessageAlert } from '../../../features/shell/failure.tsx';
import { useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';
import { formatMinute } from '../../../platform/i18n/days.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { isPlainClick, Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { MissingAttendance, useMissing } from '../attendance/missing.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { useRead } from '../queries.tsx';
import { homeStrings } from './strings.ts';

/** With how far the server's clock is ahead of the device's, which may be wrong. */
type Home = Schemas['AdminHome'] & { readonly aheadMs: number };

const readHome = async (api: Pick<Api, 'request'>): Promise<ApiResult<Home>> =>
  timed(
    await api.request<Schemas['AdminHome']>((client, init) => client.GET('/api/admin/home', init)),
  );

export function AdminHome({
  api,
  onShown,
  onWithoutSection,
}: {
  readonly api: Pick<Api, 'request'>;
  /** The home is on screen: what was chosen on an earlier visit no longer counts. */
  readonly onShown: () => void;
  /** The people page is about to open, for the students in no section. */
  readonly onWithoutSection: () => void;
}) {
  const { state, reload } = useRead<Home>('home', () => readHome(api));
  const missing = useMissing(api);
  useEffect(onShown, [onShown]);
  // The button that asked again is gone once the answer is here.
  const pageRef = useKeptFocus(state.status === 'ready' ? state.data : null, 'h2');
  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return (
      <div className="mt-4 flex flex-col items-start gap-3">
        <MessageAlert message={state.message} />
        <Button variant="secondary" onClick={() => void reload()}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  const { data } = state;
  const without = data.studentsWithoutSection;
  const numbers = [
    [data.enrolledStudents, homeStrings.students],
    [data.parents, homeStrings.parents],
    [data.teachers, homeStrings.teachers],
    [data.activeSections, homeStrings.sections],
  ] as const;
  return (
    <div ref={pageRef} className="mt-4 flex max-w-205 flex-col gap-4">
      <ul className="grid grid-cols-4 gap-2">
        {numbers.map(([count, noun]) => (
          <li
            // The number changes, its place does not.
            key={noun(1)}
            className="rounded-card border border-line bg-surface-raised px-1 py-2 text-center"
          >
            <span className="block text-2xl font-semibold">{count}</span>{' '}
            <span className="block text-sm text-ink-muted">{noun(count)}</span>
          </li>
        ))}
      </ul>
      {without === 0 ? null : (
        <div className="flex items-center justify-between gap-2 rounded-card border border-line-strong bg-surface-raised px-3 py-1">
          <span className="min-w-0">
            {enrollmentStrings.students(without)} {enrollmentStrings.none}
          </span>
          <Link
            to="/people"
            aria-label={homeStrings.showWithoutSection}
            // Another tab shows everyone: the choice is only in this one's memory.
            onClick={(event) => {
              if (isPlainClick(event)) onWithoutSection();
            }}
            className="inline-flex min-h-11 min-w-11 shrink-0 items-center justify-center font-semibold text-primary"
          >
            {homeStrings.show}
          </Link>
        </div>
      )}
      <Today today={data.today} now={Date.now() + data.aheadMs} />
      <MissingAttendance api={api} state={missing.state} reload={missing.reload} />
    </div>
  );
}

/** Cancelled has its own mark. A session that has begun and waits is the missing list's subject, from
 * two hours after its end (T2.3). */
const stateOf = (
  { cancelled, submitted, startsMinute }: Home['today']['sessions'][number],
  day: string,
  now: number,
): string | null => {
  if (submitted) return homeStrings.submitted;
  return !cancelled && now < centerTime(day, startsMinute) ? homeStrings.notStarted : null;
};

function Today({
  today: { day, closure, sessions },
  now,
}: {
  readonly today: Home['today'];
  readonly now: number;
}) {
  return (
    <section aria-labelledby="today" className="flex flex-col gap-2">
      <h2 id="today" tabIndex={-1} className="text-lg font-semibold outline-none">
        {homeStrings.today}
      </h2>
      {closure === null ? null : (
        <p className="wrap-anywhere">
          {homeStrings.closed} <bdi>{closure}</bdi>
        </p>
      )}
      {closure === null && sessions.length === 0 ? (
        <p className="text-ink-muted">{homeStrings.noSessions}</p>
      ) : null}
      {sessions.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => {
            const { sectionId, sectionName, startsMinute, cancelled, absent, teachers } = session;
            const state = stateOf(session, day, now);
            return (
              <li key={`${sectionId} ${startsMinute}`}>
                <Link
                  to={`/sections/${sectionId}`}
                  className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
                >
                  <span className="min-w-0">
                    <bdi className="block font-semibold wrap-anywhere">{sectionName}</bdi>
                    <span className="block text-sm text-ink-muted wrap-anywhere">
                      {formatMinute(startsMinute)}
                      {state === null ? null : ` · ${state}`}
                      {teachers.map((name, index) => (
                        // Two teachers of one name are two people.
                        // biome-ignore lint/suspicious/noArrayIndexKey: the row never reorders them.
                        <span key={index}>
                          {index === 0 ? ' · ' : '، '}
                          <bdi>{name}</bdi>
                        </span>
                      ))}
                    </span>
                  </span>
                  {cancelled ? (
                    <span className="shrink-0 rounded-full border border-line-strong px-3 py-0.5 text-sm text-ink-muted">
                      {homeStrings.cancelled}
                    </span>
                  ) : null}
                  {absent === 0 ? null : (
                    <span className="shrink-0 rounded-full border border-danger px-3 py-0.5 text-sm text-danger">
                      {homeStrings.absent(absent)}
                    </span>
                  )}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
