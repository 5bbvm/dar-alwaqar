// The sections, and the archived ones apart (T1.2, T1.4, screens 28, 36 and 37), with the way to
// the closures (T2.1).

import { LoadFailure } from '../../../features/shell/failure.tsx';
import { PageTitle } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { formatMinute } from '../../../platform/i18n/days.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { EmptyState } from '../../../ui/empty-state.tsx';
import { Icon } from '../../../ui/icon.tsx';
import { CalendarDays, LayoutGrid } from '../../../ui/icons.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { useRead } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import { readSections, type SectionList } from './sections-api.ts';
import { sectionStrings } from './strings.ts';
import { meetings } from './times.ts';
export const SECTIONS_PATH = '/sections';
export const ARCHIVED_PATH = '/sections/archived';
export const CLOSURES_PATH = '/sections/closures';

type Listed = SectionList['sections'][number];

export function SectionListPage({
  api,
  archived,
  onAdd,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly archived: boolean;
  readonly onAdd: () => void;
}) {
  const { state, reload } = useRead<SectionList>('sections', () => readSections(api));
  const sections = state.status === 'ready' ? state.data.sections : [];
  const shown = sections.filter(({ status }) => (status === 'archived') === archived);
  const old = sections.length - sections.filter(({ status }) => status === 'active').length;
  return (
    <>
      <div className="flex items-center justify-between gap-2">
        {/* Its own heading for each list, so the focus and the reader follow. */}
        <PageTitle key={String(archived)}>
          {archived ? sectionStrings.archivedTitle : strings.tabs.sections}
        </PageTitle>
        {archived ? null : <Button onClick={onAdd}>{sectionStrings.add}</Button>}
      </div>
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      ) : null}
      {state.status === 'ready' && shown.length === 0 ? (
        <div className="flex flex-col items-center gap-3">
          <EmptyState icon={LayoutGrid}>
            {archived ? sectionStrings.noneArchived : sectionStrings.empty}
          </EmptyState>
          {archived ? null : <Button onClick={onAdd}>{sectionStrings.addSection}</Button>}
        </div>
      ) : null}
      {shown.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {shown.map((section) => (
            <Row key={section.sectionId} section={section} />
          ))}
        </ul>
      )}
      {archived || state.status !== 'ready' ? null : (
        <Link
          to={CLOSURES_PATH}
          className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-card border border-line-strong bg-surface-raised px-5 font-semibold active:bg-surface"
        >
          <Icon icon={CalendarDays} />
          {sectionStrings.closures}
        </Link>
      )}
      {archived ? (
        <PlainLink to={SECTIONS_PATH}>{adminStrings.back}</PlainLink>
      ) : old === 0 ? null : (
        <PlainLink to={ARCHIVED_PATH}>{sectionStrings.archivedCount(old)}</PlainLink>
      )}
    </>
  );
}

export function PlainLink({ to, children }: { readonly to: string; readonly children: string }) {
  return (
    <Link
      to={to}
      className="flex min-h-11 min-w-11 items-center self-start font-semibold text-primary underline-offset-4 hover:underline"
    >
      {children}
    </Link>
  );
}

function Row({ section }: { readonly section: Listed }) {
  const { sectionId, name, status, teachers, students, timetable } = section;
  const times = meetings(
    timetable.current.length > 0 ? timetable.current : (timetable.upcoming?.slots ?? []),
  );
  return (
    <li>
      <Link
        to={`${SECTIONS_PATH}/${sectionId}`}
        className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
      >
        <span className="min-w-0">
          <bdi className="block font-semibold wrap-anywhere">{name}</bdi>
          {status === 'archived' ? null : (
            <span className="block text-sm text-ink-muted">
              {[
                enrollmentStrings.students(students),
                ...(times.length === 0
                  ? [sectionStrings.noTimes]
                  : times.map(({ days, startsMinute }) =>
                      sectionStrings.dayAt(days, formatMinute(startsMinute)),
                    )),
              ].join(' · ')}
            </span>
          )}
        </span>
        {status === 'active' && teachers === 0 ? (
          <span className="shrink-0 rounded-full border border-line-strong px-3 py-0.5 text-sm text-ink-muted">
            {sectionStrings.needsTeacher}
          </span>
        ) : null}
      </Link>
    </li>
  );
}
