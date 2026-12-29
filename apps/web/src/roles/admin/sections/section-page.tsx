// One section's page (T1.2, screen 29): its times, its teachers, and what an admin may change. Its students
// and its meetings join it with their own tickets. An archived section is only read.
import { useState } from 'react';
import type { Api } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { Link } from '../../../platform/router/react.tsx';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { LazySheet } from '../lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../page-title.tsx';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { LoadFailure } from '../people/parts.tsx';
import { useRead } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import type { SectionAction } from './section-sheets.tsx';
import { readSection, type SectionPage as Section, type Slot } from './sections-api.ts';
import { sectionStrings } from './strings.ts';
import { formatDay, hoursOf, meetings } from './times.ts';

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
  const { name, gender, groupLink, teachers, timetable } = section;
  const active = section.status === 'active';
  const { current, upcoming } = timetable;
  const open = (next: SectionAction) => (): void => setAction(next);
  const end = (how: AccountEnd): void => {
    setAction(null);
    if (how === 'closed') return;
    if (how === 'saved') toast(adminStrings.saved);
    void reload();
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
      {active ? (
        <Button block variant="dangerOutline" onClick={open({ kind: 'archive' })}>
          {sectionStrings.archive}
        </Button>
      ) : null}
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
