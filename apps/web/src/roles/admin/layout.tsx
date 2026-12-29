// The admin layout (T0.7 design §4): four destinations, on the rail and as tabs. Exams, reports and announcements
// join when they are built (D-119). Loaded only when the active role is admin.
import { useState } from 'react';
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { loadChunk } from '../../platform/pwa/chunk.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { useAdmins, useNotices } from './admin-data.ts';
import { Backups } from './backups.tsx';
import { CenterSettings } from './center-settings.tsx';
import { LazyPage } from './lazy-page.tsx';
import { NoticesPanel } from './notices.tsx';
import { AdminQueries } from './queries.tsx';
import { SecuritySettings } from './security-settings.tsx';
import { useSlipGuard } from './slip-guard.tsx';
import { createSlipStore } from './slips.ts';

const loadPeople = () => loadChunk(() => import('./people/pages.tsx'));

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: 'home', empty: strings.empty.adminHome },
  {
    path: '/sections',
    label: strings.tabs.sections,
    icon: 'sections',
    empty: strings.empty.sections,
  },
  {
    path: '/people',
    label: strings.tabs.people,
    icon: 'people',
    empty: strings.empty.people,
    nested: true,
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
  const { api, user } = props;
  // Above every page, so no page change loses a password that is not on paper yet.
  const [slips] = useState(createSlipStore);
  const { history, sheet, ...guarded } = useSlipGuard(slips, props);
  const { onChunkFailure } = guarded;
  // One copy of the security data for the bell, the notices page and the settings (T0.7b).
  const { admins, reloadAdmins, ensureAdmins } = useAdmins(api);
  const notices = useNotices(api);
  return (
    <RouterProvider history={history}>
      <RoleShell
        {...props}
        {...guarded}
        destinations={DESTINATIONS}
        wide="rail"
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
          '/people': {
            ownTitle: true,
            content: (
              <LazyPage
                title={strings.tabs.people}
                load={loadPeople}
                pageProps={{
                  api,
                  slips,
                  onAdminRenamed: () => void reloadAdmins(),
                  onChunkFailure,
                }}
                onChunkFailure={onChunkFailure}
              />
            ),
          },
          '/settings': {
            content: (
              <>
                <CenterSettings api={api} />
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
          },
        }}
      />
      {sheet}
    </RouterProvider>
  );
}
