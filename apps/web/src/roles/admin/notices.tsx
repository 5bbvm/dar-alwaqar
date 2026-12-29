// The security notices on the bell's page (T0.7b design 4.6): oldest first, as sent; opening the
// page reads them again and marks nothing. Only «تعليم الكل كمقروء» marks, and only what is shown.
import { useEffect, useState } from 'react';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { AdminList, SecurityNotice } from '../../platform/api/client.ts';
import { formatDateTime, isolate } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Button } from '../../ui/button.tsx';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Icon, type IconGlyph } from '../../ui/icon.tsx';
import {
  Download,
  LifeBuoy,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  TriangleAlert,
  Users,
} from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import type { NoticesState } from './admin-data.ts';
import { personName } from './names.ts';
import type { Loaded } from './queries.tsx';
import { adminStrings } from './strings.ts';

export function MessageAlert({ message }: { readonly message: ShellMessage }) {
  return (
    <InlineAlert tone="error">
      {message.text}
      {message.requestId ? <RequestReference id={message.requestId} /> : null}
    </InlineAlert>
  );
}

const ICONS: Record<SecurityNotice['action'], IconGlyph> = {
  'account.failure_pattern': ShieldAlert,
  'admin.added': Users,
  'admin.reissued': Users,
  'admin.removed': Users,
  'admin.disabled': Users,
  'admin.enabled': Users,
  'admin.renamed': Users,
  'admin.roles_changed': Users,
  'mfa.failure_pattern': ShieldAlert,
  'mfa.login_totp': Smartphone,
  'mfa.enrolled': ShieldCheck,
  'mfa.recovery_used': LifeBuoy,
  'mfa.reset_by_peer': RotateCcw,
  'mfa.break_glass': RotateCcw,
  'mfa.cleared_after_restore': RotateCcw,
  'backup.downloaded': Download,
  'service.errors': TriangleAlert,
  'service.alert': TriangleAlert,
  'settings.updated': Settings,
};

/** A notice about the system (D-109) or the center's settings (T1.1): it names no account. */
export const isSystemNotice = (action: SecurityNotice['action']): boolean =>
  action === 'service.errors' || action === 'service.alert' || action === 'settings.updated';

/** The title and the detail line of a notice, from its action and details (design 4.6). */
export function describeNotice(
  notice: SecurityNotice,
  name: (id: string | null) => string,
): { readonly title: string; readonly detail: string | null } {
  if (notice.details === null) {
    return { title: adminStrings.unreadableTitle, detail: adminStrings.unreadableDetail };
  }
  const titles = adminStrings.noticeTitles;
  switch (notice.action) {
    case 'account.failure_pattern':
      return {
        title: titles[notice.action],
        detail: adminStrings.failures(notice.details.windowFailures),
      };
    case 'mfa.failure_pattern':
      return {
        title: titles[notice.action],
        detail: `${adminStrings.failures(notice.details.windowFailures)} · ${adminStrings.failuresFactor[notice.details.factor]}`,
      };
    case 'mfa.recovery_used':
      return notice.details.kind === 'enrolment'
        ? { title: adminStrings.enrolmentCodeUsed, detail: null }
        : {
            title: titles[notice.action],
            detail: adminStrings.codesRemaining(notice.details.remaining),
          };
    case 'service.errors':
      return {
        title: titles[notice.action],
        detail: adminStrings.serverErrors(notice.details.errors, notice.details.appErrors),
      };
    case 'service.alert':
      return {
        title: adminStrings.alertTitles[notice.details.kind],
        detail: adminStrings.alertDetails[notice.details.kind],
      };
    case 'settings.updated':
      return {
        title: titles[notice.action],
        detail: adminStrings.settingsChanged(
          notice.details.fields.map((field) => adminStrings.settingsFields[field]).join('، '),
          isolate(name(notice.actorId)),
        ),
      };
    case 'admin.roles_changed': {
      const by = adminStrings.noticeBy(isolate(name(notice.actorId)));
      const { change, role } = notice.details;
      return {
        title: titles[notice.action],
        detail: `${(change === 'granted' ? adminStrings.roleGranted : adminStrings.roleRevoked)(adminStrings.roleNames[role])} · ${by}`,
      };
    }
    case 'admin.added':
    case 'admin.reissued':
    case 'admin.removed':
    case 'admin.disabled':
    case 'admin.enabled':
    case 'admin.renamed':
    case 'mfa.reset_by_peer':
      return {
        title: titles[notice.action],
        detail: adminStrings.noticeBy(isolate(name(notice.actorId))),
      };
    default:
      return { title: titles[notice.action], detail: null };
  }
}

type NoticesPanelProps = {
  readonly state: NoticesState;
  /** Needed to name the admins in the notices; a failed read fails the page, never misnames. */
  readonly admins: Loaded<AdminList>;
  readonly reloadAdmins: () => Promise<void>;
  /** Reads the admins if they were never read. */
  readonly ensureAdmins: () => void;
  readonly selfId: string;
};

/**
 * The notices page. Its status region stays mounted and the empty state is put into it, so marking
 * everything seen is announced: a live region that arrives with its text is often not (§6).
 */
export function NoticesPanel(props: NoticesPanelProps) {
  const { notices } = props.state;
  const empty =
    notices.status === 'ready' &&
    notices.data.notices.length === 0 &&
    props.admins.status === 'ready';
  return (
    <>
      <NoticesBody {...props} />
      <div role="status">
        {empty ? <EmptyState icon={ShieldCheck}>{adminStrings.noticesEmpty}</EmptyState> : null}
      </div>
    </>
  );
}

function NoticesBody({ state, admins, reloadAdmins, ensureAdmins, selfId }: NoticesPanelProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  const { reload } = state;

  // Opening the page reads the notices again; it marks nothing.
  useEffect(() => {
    void reload();
    ensureAdmins();
  }, [reload, ensureAdmins]);

  const { notices } = state;
  const failed =
    notices.status === 'failed'
      ? notices.message
      : admins.status === 'failed'
        ? admins.message
        : null;
  if (failed !== null) {
    const retry = (): void => {
      if (notices.status === 'failed') void reload();
      if (admins.status === 'failed') void reloadAdmins();
    };
    return (
      <div className="mt-4 flex flex-col gap-3">
        <MessageAlert message={failed} />
        <Button variant="secondary" onClick={retry}>
          {strings.errors.retry}
        </Button>
      </div>
    );
  }
  // Loading (a failure returned above): the skeleton until both reads are in.
  if (notices.status !== 'ready' || admins.status !== 'ready') {
    return <Skeleton />;
  }
  const list = notices.data.notices;
  // Empty: the panel's status region shows it.
  if (list.length === 0) return null;
  const name = (id: string | null) => personName(id, selfId, admins.data.admins);

  const markSeen = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    setError(await state.markSeen());
    setBusy(false);
  };

  return (
    <section aria-labelledby="notices-title" className="mt-4 flex flex-col gap-3">
      <h2 id="notices-title" className="text-lg font-semibold">
        {adminStrings.noticesTitle}
      </h2>
      <ol className="flex flex-col gap-2">
        {list.map((notice) => {
          const { title, detail } = describeNotice(notice, name);
          return (
            <li
              key={notice.id}
              className="flex gap-3 rounded-card border border-line bg-surface-raised p-3"
            >
              <span className="text-primary">
                <Icon icon={notice.details === null ? ShieldAlert : ICONS[notice.action]} />
              </span>
              <div className="flex min-w-0 flex-col gap-0.5">
                <p className="font-semibold">{title}</p>
                {isSystemNotice(notice.action) ? null : (
                  <p className="text-sm">
                    {adminStrings.noticeAccount(isolate(name(notice.subjectId)))}
                  </p>
                )}
                {detail === null ? null : <p className="text-sm text-ink-muted">{detail}</p>}
                <p className="text-sm text-ink-muted">
                  {formatDateTime(new Date(notice.occurredAt))}
                </p>
              </div>
            </li>
          );
        })}
      </ol>
      {notices.data.more ? (
        <p className="text-sm text-ink-muted">{adminStrings.noticesMore}</p>
      ) : null}
      {error === null ? null : <MessageAlert message={error} />}
      <Button
        block
        busy={busy}
        busyLabel={adminStrings.markAllSeen}
        onClick={() => void markSeen()}
      >
        {adminStrings.markAllSeen}
      </Button>
    </section>
  );
}
