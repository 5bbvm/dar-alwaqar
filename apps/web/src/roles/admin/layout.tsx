// The admin layout (T0.7 design §4, design V10: the rail holds all seven; phones get three tabs and «المزيد»). Loaded only when the active role is admin.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { useAdmins, useNotices } from './admin-data.ts';
import { Backups } from './backups.tsx';
import { NoticesPanel } from './notices.tsx';
import { AdminQueries } from './queries.tsx';
import { SecuritySettings } from './security-settings.tsx';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: 'home', empty: strings.empty.adminHome },
  {
    path: '/sections',
    label: strings.tabs.sections,
    icon: 'sections',
    empty: strings.empty.sections,
  },
  { path: '/people', label: strings.tabs.people, icon: 'people', empty: strings.empty.people },
  { path: '/exams', label: strings.tabs.exams, icon: 'exams', empty: strings.empty.exams },
  {
    path: '/reports',
    label: strings.tabs.reports,
    icon: 'reports',
    empty: strings.empty.reports,
  },
  {
    path: '/announcements',
    label: strings.tabs.announcements,
    icon: 'announcements',
    empty: strings.empty.announcements,
  },
  {
    path: '/settings',
    label: strings.tabs.settings,
    icon: 'settings',
    empty: strings.empty.settings,
  },
];

export default function AdminLayout(props: RoleLayoutProps) {
  return (
    <AdminQueries>
      <AdminShell {...props} />
    </AdminQueries>
  );
}

function AdminShell(props: RoleLayoutProps) {
  const { api, user, onChunkFailure } = props;
  // One copy of the security data for the bell, the notices page and the settings (T0.7b).
  const { admins, reloadAdmins, ensureAdmins } = useAdmins(api);
  const notices = useNotices(api);
  return (
    <RoleShell
      {...props}
      destinations={DESTINATIONS}
      wide="rail"
      phoneTabs={3}
      inbox={{
        unseen: notices.unseen,
        content: (
          <NoticesPanel
            state={notices}
            admins={admins}
            reloadAdmins={reloadAdmins}
            ensureAdmins={ensureAdmins}
            selfId={user.personId}
          />
        ),
      }}
      pages={{
        '/settings': (
          <>
            <SecuritySettings
              api={api}
              admins={admins}
              reloadAdmins={reloadAdmins}
              ensureAdmins={ensureAdmins}
              onChunkFailure={onChunkFailure}
            />
            <Backups api={api} onChunkFailure={onChunkFailure} />
          </>
        ),
      }}
    />
  );
}
