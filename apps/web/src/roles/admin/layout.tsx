// The admin layout (T0.7 design §4): four destinations, on the rail and as tabs. Exams, reports and announcements
// join when they are built (D-119). Loaded only when the active role is admin.
import { useCallback, useState } from 'react';
import { createUnsentStore, useLeaveGuard } from '../../features/attendance/leave-guard.tsx';
import { LazyPage } from '../../features/shell/lazy-page.tsx';
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { loadChunk } from '../../platform/pwa/chunk.ts';
import { RouterProvider, usePath } from '../../platform/router/react.tsx';
import { useAdmins, useNotices } from './admin-data.ts';
import { Backups } from './backups.tsx';
import { CenterSettings } from './center-settings.tsx';
import { AdminHome } from './home/home.tsx';
import { MembersSection } from './members/section.tsx';
import { NoticesPanel } from './notices.tsx';
import { AdminQueries } from './queries.tsx';
import { useSlipGuard } from './slip-guard.tsx';
import { createSlipStore } from './slips.ts';

const loadSections = () => loadChunk(() => import('./sections/pages.tsx'));
const loadPeople = () => loadChunk(() => import('./people/pages.tsx'));

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: 'home', empty: strings.empty.adminHome },
  {
    path: '/sections',
    label: strings.tabs.sections,
    icon: 'sections',
    empty: strings.empty.sections,
    nested: true,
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
  // Above every page, so no page change loses a password that is not on paper yet, or attendance not sent.
  const [slips] = useState(createSlipStore);
  const [unsent] = useState(createUnsentStore);
  const slipGuard = useSlipGuard(slips, props);
  // Inside the slips' guard: the two never hold something at once, each on pages of its own.
  const { history, sheet, ...guarded } = useLeaveGuard(
    unsent,
    { ...slipGuard, holdUpdates: props.holdUpdates },
    slipGuard.history,
  );
  const { onChunkFailure } = guarded;
  // One copy of the security data for the bell, the notices page and the settings (T0.7b).
  const { admins, reloadAdmins, ensureAdmins } = useAdmins(api);
  const notices = useNotices(api);
  // The home opens the students in no section. In memory only, like every choice of the people's lists.
  const [withoutSection, setWithoutSection] = useState(false);
  const onHomeShown = useCallback(() => setWithoutSection(false), []);
  const path = usePath();
  // The people page keeps its own copy, so leaving it, or never reaching it, makes the next visit show everyone.
  if (withoutSection && path !== '/' && path !== '/people') setWithoutSection(false);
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
          '/': {
            content: (
              <AdminHome
                api={api}
                onShown={onHomeShown}
                onWithoutSection={() => setWithoutSection(true)}
              />
            ),
          },
          '/sections': {
            ownTitle: true,
            content: (
              <LazyPage
                title={strings.tabs.sections}
                load={loadSections}
                pageProps={{ api, unsent, onChunkFailure }}
                onChunkFailure={onChunkFailure}
              />
            ),
          },
          '/people': {
            ownTitle: true,
            content: (
              <LazyPage
                title={strings.tabs.people}
                load={loadPeople}
                pageProps={{
                  api,
                  slips,
                  selfId: user.personId,
                  withoutSection,
                  onAdminsChanged: () => void reloadAdmins(),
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
                <MembersSection
                  api={api}
                  slips={slips}
                  onChanged={() => void reloadAdmins()}
                  onChunkFailure={onChunkFailure}
                />
                <Backups api={api} onChunkFailure={onChunkFailure} />
              </>
            ),
          },
        }}
      />
      {slipGuard.sheet}
      {sheet}
    </RouterProvider>
  );
}
