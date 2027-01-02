// The parent's notices (T3.1, screen 11), the newest first. What is new stays marked while the page is open; the
// server hears that it was shown. The shell shows the heading.
import { useEffect, useRef, useState } from 'react';
import { MessageAlert } from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import { formatMinute, today, weekdayAndDay } from '../../platform/i18n/days.ts';
import { isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Icon } from '../../ui/icon.tsx';
import { Bell, Check } from '../../ui/icons.ts';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { InboxNotice, InboxState } from './inbox-data.ts';
import { PageFailure } from './page-failure.tsx';
import { inboxStrings as text } from './strings.ts';

/** «زيد غائب اليوم», «تصحيح: أحمد متأخر», «تقييم جديد: أحمد». */
export function titleOf({ kind, studentName, studentGender, heldOn }: InboxNotice): string {
  const name = isolate(studentName);
  const word = (status: keyof typeof text.statuses) => text.statuses[status][studentGender];
  switch (kind) {
    case 'evaluation':
      return text.evaluation(name);
    case 'corrected_present':
      return text.corrected(name, word('present'));
    case 'corrected_late':
      return text.corrected(name, word('late'));
    case 'corrected_absent':
      return text.corrected(name, word('absent'));
    case 'corrected_excused':
      return text.corrected(name, word('excused'));
    default:
      return heldOn === today() ? text.today(name, word(kind)) : `${name} ${word(kind)}`;
  }
}

export function InboxPanel({ state }: { readonly state: InboxState }) {
  const { list, current, failure, isNew, retry, older } = state;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  const rows = useRef<HTMLOListElement>(null);
  /** Where the page begins that was asked for last. */
  const [asked, setAsked] = useState(0);

  // The last page takes the button away: the focus goes to the first notice that came, not nowhere.
  const ended = list !== null && list.next === null && list.notices.length > asked;
  useEffect(() => {
    const { activeElement, body } = document;
    if (ended && asked > 0 && (activeElement === null || activeElement === body)) {
      (rows.current?.children[asked] as HTMLElement | undefined)?.focus({ preventScroll: true });
    }
  }, [ended, asked]);

  const failed =
    failure === null ? null : (
      <div className="mt-4">
        <PageFailure message={failure} onRetry={retry} />
      </div>
    );
  if (list === null) return failed ?? <Skeleton />;
  if (list.notices.length === 0) {
    return failed ?? <EmptyState icon={Bell}>{strings.shell.notificationsEmpty}</EmptyState>;
  }
  const more = async (): Promise<void> => {
    setBusy(true);
    setAsked(list.notices.length);
    setError(await older());
    setBusy(false);
  };
  return (
    <>
      {failed}
      <div className="mt-4 flex flex-col gap-3">
        <ol ref={rows} className="flex flex-col gap-2">
          {list.notices.map((notice) => {
            const fresh = isNew(notice);
            return (
              <li
                key={notice.noticeId}
                tabIndex={-1}
                className="flex gap-3 rounded-card border border-line bg-surface-raised p-3"
              >
                <span className="text-primary">
                  <Icon icon={fresh ? Bell : Check} />
                </span>
                <div className="min-w-0">
                  <p className={`wrap-anywhere ${fresh ? 'font-semibold' : ''}`}>
                    {fresh ? <span className="sr-only">{text.unread}: </span> : null}
                    {titleOf(notice)}
                  </p>
                  <p className="text-sm text-ink-muted wrap-anywhere">
                    <bdi>{notice.sectionName}</bdi> · {weekdayAndDay(notice.heldOn)}،{' '}
                    {formatMinute(notice.startsMinute)}
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
        {error === null ? null : <MessageAlert message={error} />}
        {list.next === null ? null : (
          <Button
            variant="secondary"
            block
            disabled={!current}
            busy={busy}
            busyLabel={text.older}
            onClick={() => void more()}
          >
            {text.older}
          </Button>
        )}
        <p className="text-sm text-ink-muted">{text.kept}</p>
      </div>
    </>
  );
}
