// The days without classes (T2.1, screens 31 and 54): the list, adding one, and removing one.
import { useState } from 'react';
import { LoadFailure } from '../../../features/shell/failure.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import { PageTitle, useKeptFocus } from '../../../features/shell/page-title.tsx';
import type { Api } from '../../../platform/api/client.ts';
import { formatDay, formatFirstDay } from '../../../platform/i18n/days.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { loadChunk } from '../../../platform/pwa/chunk.ts';
import { Button } from '../../../ui/button.tsx';
import { EmptyState } from '../../../ui/empty-state.tsx';
import { CalendarDays } from '../../../ui/icons.ts';
import { Skeleton } from '../../../ui/skeleton.tsx';
import { useToast } from '../../../ui/toast.tsx';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { useRead } from '../queries.tsx';
import { adminStrings } from '../strings.ts';
import { type Closures, readClosures } from './calendar-api.ts';
import type { CalendarAction } from './calendar-sheets.tsx';
import { calendarStrings } from './strings.ts';

export const loadCalendarSheets = () => loadChunk(() => import('./calendar-sheets.tsx'));

export function ClosuresPage({
  api,
  onChunkFailure,
}: {
  readonly api: Pick<Api, 'request' | 'reauth'>;
  readonly onChunkFailure: () => boolean;
}) {
  const toast = useToast();
  const { state, reload } = useRead<Closures>('closures', () => readClosures(api));
  const [action, setAction] = useState<CalendarAction | null>(null);
  const pageRef = useKeptFocus(state.status === 'ready' ? state.data : null);
  const closures = state.status === 'ready' ? state.data.closures : [];
  const end = (how: AccountEnd): void => {
    setAction(null);
    if (how === 'closed') return;
    if (how === 'saved') toast(adminStrings.saved);
    void reload();
  };
  return (
    <div ref={pageRef} className="flex flex-col gap-4">
      <div className="flex items-center justify-between gap-2">
        <PageTitle>{calendarStrings.closures}</PageTitle>
        <Button onClick={() => setAction({ kind: 'close' })}>{calendarStrings.add}</Button>
      </div>
      <p className="text-ink-muted">{calendarStrings.lead}</p>
      {state.status === 'loading' ? <Skeleton /> : null}
      {state.status === 'failed' ? (
        <LoadFailure message={state.message} onRetry={() => void reload()} />
      ) : null}
      {state.status === 'ready' && closures.length === 0 ? (
        <EmptyState icon={CalendarDays}>{calendarStrings.noClosures}</EmptyState>
      ) : null}
      {closures.length === 0 ? null : (
        <ul className="flex flex-col gap-2">
          {closures.map((closure) => {
            const { closureId, startsOn, endsOn, label } = closure;
            return (
              <li
                key={closureId}
                className="flex min-h-14 items-center justify-between gap-2 rounded-card border border-line bg-surface-raised px-3 py-2"
              >
                <div className="min-w-0">
                  <bdi className="block font-semibold wrap-anywhere">{label}</bdi>
                  <p className="text-sm text-ink-muted">
                    {startsOn === endsOn
                      ? formatDay(endsOn)
                      : calendarStrings.between(
                          formatFirstDay(startsOn, endsOn),
                          formatDay(endsOn),
                        )}
                  </p>
                </div>
                <Button
                  variant="quiet"
                  className="shrink-0"
                  aria-label={calendarStrings.removeNamed(isolate(label))}
                  onClick={() => setAction({ kind: 'reopen', closure })}
                >
                  {calendarStrings.remove}
                </Button>
              </li>
            );
          })}
        </ul>
      )}
      {action === null ? null : (
        <LazySheet
          load={loadCalendarSheets}
          sheetProps={{ api, action, onEnd: end }}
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
