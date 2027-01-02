// One section's page (T1.2, T1.4, screens 29 and 49): its times, its teachers, its students, its extra
// and cancelled sessions (T2.1), and what an admin may change. An archived section is only read.
import { useRef, useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { formatDay, today } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { InlineAlert } from '../../../ui/inline-alert.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { pastPath } from '../attendance/attendance-api.ts';
import { pastStrings } from '../attendance/strings.ts';
import type { CalendarAction } from '../calendar/calendar-sheets.tsx';
import { loadCalendarSheets } from '../calendar/closures-page.tsx';
import { plannedKey, SectionSessions } from '../calendar/section-sessions.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import { when } from '../enrollment/student-sections.tsx';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { useRead, useReload } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import type { SectionAction } from './section-sheets.tsx';
import { readSection, type SectionPage as Section, type Slot } from './sections-api.ts';
import { sectionStrings } from './strings.ts';
import { hoursOf, meetings } from './times.ts';

const loadSheets = () => loadChunk(() => import('./section-sheets.tsx'));

export function SectionPage({
  api,
  sectionId,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly sectionId: string;
  readonly onChunkFailure: () => boolean;
}) {
  const toast = useToast();
  const { state, reload } = useRead<Section>(`section:${sectionId}`, () =>
    readSection(api, sectionId),
  );
  const [action, setAction] = useState<SectionAction | null>(null);
  const [planning, setPlanning] = useState<CalendarAction | null>(null);
  const reloadPlanned = useReload(plannedKey(sectionId));
  /** The admin asked to archive a section that has students. */
  const [kept, setKept] = useState(false);
  const studentsRef = useRef<HTMLHeadingElement>(null);
  const pageRef = useKeptFocus(state.status === 'ready' ? state.data : null);

  if (state.status === 'loading') return <Skeleton />;
  if (state.status === 'failed') {
    return (
      <>
        <PageTitle>{strings.tabs.sections}</PageTitle>
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      </>
    );
  }
  const section = state.data;
  const { name, gender, groupLink, teachers, students, timetable } = section;
  const now = today();
  /** Who must leave first: a student whose last day is today already does. */
  const staying = students.filter(({ endsOn }) => endsOn === null).length;
  const active = section.status === 'active';
  const { current, upcoming } = timetable;
  const open = (next: SectionAction) => (): void => {
    setKept(false);
    setAction(next);
  };
  const end = (how: AccountEnd): void => {
    setAction(null);
    setPlanning(null);
    if (how === 'closed') return;
    if (how === 'saved') toast(adminStrings.saved);
    // Both: a new session moves the section's version, and new times remove sessions.
    void reload();
    reloadPlanned();
  };

  return (
    <div ref={pageRef} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <PageTitle>
          <bdi>{name}</bdi>
        </PageTitle>
        {active ? (
          <Button variant="quiet" className="shrink-0" onClick={open({ kind: 'edit' })}>
            {sectionStrings.edit}
          </Button>
        ) : (
          <span className="shrink-0 rounded-full border border-line-strong px-3 py-0.5 text-sm text-ink-muted">
            {sectionStrings.archived}
          </span>
        )}
      </div>
      <p className="text-ink-muted">{`${sectionStrings.gender}: ${sectionStrings.genders[gender]}`}</p>
      {groupLink === null ? null : (
        <p>
          <a
            href={groupLink}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-11 items-center font-semibold text-primary underline"
          >
            {sectionStrings.linkOf}
          </a>
        </p>
      )}
      <section aria-labelledby="section-times" className="flex flex-col gap-2">
        <h2 id="section-times" className="text-lg font-semibold">
          {sectionStrings.times}
        </h2>
        {current.length > 0 ? <Times slots={current} /> : null}
        {upcoming === null ? null : (
          <Times slots={upcoming.slots} title={sectionStrings.upcoming(formatDay(upcoming.from))} />
        )}
        {current.length === 0 && upcoming === null ? (
          <p className="text-ink-muted">{sectionStrings.noTimes}</p>
        ) : null}
        {active ? (
          <Button block variant="secondary" onClick={open({ kind: 'schedule' })}>
            {current.length === 0 && upcoming === null
              ? sectionStrings.setTimes
              : sectionStrings.editTimes}
          </Button>
        ) : null}
      </section>
      {active ? (
        <section aria-labelledby="section-teachers" className="flex flex-col gap-2">
          <h2 id="section-teachers" className="text-lg font-semibold">
            {sectionStrings.teachers}
          </h2>
          {teachers.length === 0 ? (
            <p className="text-ink-muted">{sectionStrings.noTeacher}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {teachers.map((teacher) => (
                <li
                  key={teacher.personId}
                  className="flex items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-1"
                >
                  <Link
                    to={`/people/${teacher.personId}`}
                    className="flex min-h-11 min-w-0 flex-1 items-center font-semibold"
                  >
                    <bdi className="min-w-0 wrap-anywhere">{teacher.fullName}</bdi>
                  </Link>
                  <Button
                    variant="quiet"
                    className="shrink-0"
                    aria-label={sectionStrings.removeNamed(isolate(teacher.fullName))}
                    onClick={open({ kind: 'remove', teacher })}
                  >
                    {sectionStrings.remove}
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <Button block variant="secondary" onClick={open({ kind: 'assign' })}>
            {sectionStrings.assign}
          </Button>
        </section>
      ) : null}
      {active || students.length > 0 ? (
        <section aria-labelledby="section-students" className="flex flex-col gap-2">
          <h2
            id="section-students"
            ref={studentsRef}
            tabIndex={-1}
            className="text-lg font-semibold outline-none"
          >
            {enrollmentStrings.studentsTitle(
              students.filter(({ startsOn }) => startsOn <= now).length,
            )}
          </h2>
          {students.length === 0 ? null : (
            <ul className="flex flex-col gap-2">
              {students.map((student) => (
                <li key={student.personId}>
                  <Link
                    to={`/people/${student.personId}`}
                    className="flex min-h-14 flex-col justify-center rounded-card border border-line bg-surface-raised px-3 py-2"
                  >
                    <bdi className="font-semibold wrap-anywhere">{student.fullName}</bdi>
                    <span className="text-sm text-ink-muted">{when(student, now)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
      {active ? (
        <SectionSessions
          api={api}
          section={section}
          onAction={(next) => {
            setKept(false);
            setPlanning(next);
          }}
        />
      ) : null}
      <Link
        to={pastPath(sectionId)}
        className="flex min-h-11 items-center justify-center rounded-card border border-line-strong bg-surface-raised px-5 font-semibold active:bg-surface"
      >
        {pastStrings.title}
      </Link>
      {kept && staying > 0 ? (
        <>
          <InlineAlert tone="error">{enrollmentStrings.inUse(staying)}</InlineAlert>
          <Button block variant="secondary" onClick={() => studentsRef.current?.focus()}>
            {enrollmentStrings.showStudents}
          </Button>
        </>
      ) : null}
      {active ? (
        <Button
          block
          variant="dangerOutline"
          onClick={staying > 0 ? () => setKept(true) : open({ kind: 'archive' })}
        >
          {sectionStrings.archive}
        </Button>
      ) : null}
      {planning === null ? null : (
        <LazySheet
          load={loadCalendarSheets}
          sheetProps={{ api, action: planning, onEnd: end }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setPlanning(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
      {action === null ? null : (
        <LazySheet
          load={loadSheets}
          sheetProps={{ api, section, action, onEnd: end }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAction(null);
            toast(strings.errorScreen.title);
          }}
        />
      )}
    </div>
  );
}

function Times({ slots, title }: { readonly slots: readonly Slot[]; readonly title?: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-surface-raised p-3">
      {title === undefined ? null : <p className="text-sm font-semibold">{title}</p>}
      {meetings(slots).map((meeting) => (
        <div key={hoursOf(meeting)}>
          <p className="font-semibold">{meeting.days}</p>
          <p className="text-ink-muted">{hoursOf(meeting)}</p>
        </div>
      ))}
    </div>
  );
}
