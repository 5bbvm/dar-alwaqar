// A section's extra and cancelled sessions from today on, on its page (T2.1), and adding an extra one.

import { LoadFailure } from '../../../features/shell/failure.tsx';
import { useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { weekdayAndDay } from '../../../platform/i18n/days.ts';
import { Button } from '../../../ui/button.tsx';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useRead } from '../queries.tsx';
import { hoursOf } from '../sections/times.ts';
import { type PlannedSessions, readPlanned } from './calendar-api.ts';
import type { CalendarAction } from './calendar-sheets.tsx';
import { sessionName } from './session-words.ts';
import { calendarStrings } from './strings.ts';

/** The key of its read: a change of the section's times can change it too. */
export const plannedKey = (sectionId: string): string => `class-sessions:${sectionId}`;

export function SectionSessions({
  api,
  section,
  onAction,
}: {
  readonly api: Pick<Api, 'request'>;
  readonly section: { readonly sectionId: string; readonly name: string };
  readonly onAction: (action: CalendarAction) => void;
}) {
  const { sectionId } = section;
  const { state, reload } = useRead<PlannedSessions>(plannedKey(sectionId), () =>
    readPlanned(api, sectionId),
  );
  // An undone cancellation leaves the list, and its button with it.
  const partRef = useKeptFocus(state.status === 'ready' ? state.data : null, 'h2');
  const sessions = state.status === 'ready' ? state.data.sessions : [];
  return (
    <section ref={partRef} aria-labelledby="section-sessions" className="flex flex-col gap-2">
      <h2 id="section-sessions" tabIndex={-1} className="text-lg font-semibold outline-none">
        {calendarStrings.sessions}
      </h2>
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      ) : null}
      {sessions.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {sessions.map((session) => {
            const { heldOn, startsMinute, extra, cancelled } = session;
            const name = sessionName(session);
            return (
              <li
                key={`${heldOn} ${startsMinute}`}
                className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
              >
                <div className="min-w-0">
                  <p className="font-semibold">{weekdayAndDay(heldOn)}</p>
                  <p className="text-sm text-ink-muted">
                    {[
                      hoursOf(session),
                      ...(extra ? [calendarStrings.extra] : []),
                      ...(cancelled ? [calendarStrings.cancelled] : []),
                    ].join(' · ')}
                  </p>
                </div>
                <Button
                  variant="quiet"
                  className="shrink-0"
                  aria-label={
                    cancelled ? calendarStrings.undoNamed(name) : calendarStrings.cancelNamed(name)
                  }
                  onClick={() =>
                    onAction({ kind: cancelled ? 'restore' : 'cancel', sectionId, session })
                  }
                >
                  {cancelled ? calendarStrings.undo : calendarStrings.cancel}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      <Button block variant="secondary" onClick={() => onAction({ kind: 'extra', section })}>
        {calendarStrings.extra}
      </Button>
    </section>
  );
}
