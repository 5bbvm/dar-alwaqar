// The parent's notices (T3.1, screen 11), the newest first. What is new stays marked while the page is open; the
// server hears that it was shown. The shell shows the heading.
import { useEffect, useState } from 'react';
import { LoadFailure, MessageAlert } from '../../features/shell/failure.tsx';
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
  const { inbox, reload, older, markShown } = state;
  const [opened, setOpened] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  /** Sent once per visit, whatever came back. */
  const [told] = useState(() => new Set<string>());

  // The copy from the app's start may be hours old: nothing is marked before the page has read again.
  useEffect(() => {
    void reload().then(() => setOpened(true));
  }, [reload]);

  const notices = inbox.status === 'ready' ? inbox.data.notices : null;
  useEffect(() => {
    if (!opened || notices === null) return;
    const shown = notices.filter(({ seen, noticeId }) => !seen && !told.has(noticeId));
    if (shown.length === 0) return;
    for (const { noticeId } of shown) told.add(noticeId);
    void markShown(shown);
  }, [opened, notices, told, markShown]);

  if (inbox.status === 'failed') {
    return (
      <div className="mt-4">
        <LoadFailure message={inbox.message} onRetry={() => void reload()} />
      </div>
    );
  }
  if (notices === null || inbox.status !== 'ready') return <Skeleton />;
  if (notices.length === 0) {
    return <EmptyState icon={Bell}>{strings.shell.notificationsEmpty}</EmptyState>;
  }
  const more = async (): Promise<void> => {
    setBusy(true);
    setError(await older());
    setBusy(false);
  };
  return (
    <div className="mt-4 flex flex-col gap-3">
      <ol className="flex flex-col gap-2">
        {notices.map((notice) => (
          <li
            key={notice.noticeId}
            className="flex gap-3 rounded-card border border-line bg-surface-raised p-3"
          >
            <span className="text-primary">
              <Icon icon={notice.seen ? Check : Bell} />
            </span>
            <div className="min-w-0">
              <p className={`wrap-anywhere ${notice.seen ? '' : 'font-semibold'}`}>
                {notice.seen ? null : <span className="sr-only">{text.unread}: </span>}
                {titleOf(notice)}
              </p>
              <p className="text-sm text-ink-muted wrap-anywhere">
                <bdi>{notice.sectionName}</bdi> · {weekdayAndDay(notice.heldOn)}،{' '}
                {formatMinute(notice.startsMinute)}
              </p>
            </div>
          </li>
        ))}
      </ol>
      {error === null ? null : <MessageAlert message={error} />}
      {inbox.data.next === null ? null : (
        <Button
          variant="secondary"
          block
          busy={busy}
          busyLabel={text.older}
          onClick={() => void more()}
        >
          {text.older}
        </Button>
      )}
      <p className="text-sm text-ink-muted">{text.kept}</p>
    </div>
  );
}
