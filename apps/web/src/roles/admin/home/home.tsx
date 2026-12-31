// The admin's home (T1.5, screen 16): the center's numbers, the students in no section and today's sessions, from
// one request. In the layout's own chunk: it is the first page an admin sees.
import { useEffect } from 'react';
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { isPlainClick, Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { MessageAlert } from '../notices.tsx';
import { useKeptFocus } from '../page-title.tsx';
import { useRead } from '../queries.tsx';
import { formatMinute } from '../sections/times.ts';
import { homeStrings } from './strings.ts';

type Home = Schemas['AdminHome'];

const readHome = (api: Pick<Api, 'request'>): Promise<ApiResult<Home>> =>
  api.request<Home>((client, init) => client.GET('/api/admin/home', init));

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
      <Today today={data.today} />
    </div>
  );
}

function Today({ today: { closure, sessions } }: { readonly today: Home['today'] }) {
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
          {sessions.map(({ sectionId, sectionName, startsMinute, cancelled, teachers }) => (
            <li key={`${sectionId} ${startsMinute}`}>
              <Link
                to={`/sections/${sectionId}`}
                className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
              >
                <span className="min-w-0">
                  <bdi className="block font-semibold wrap-anywhere">{sectionName}</bdi>
                  <span className="block text-sm text-ink-muted wrap-anywhere">
                    {formatMinute(startsMinute)}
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
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
