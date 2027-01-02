// The teacher layout (T0.7 design §4, design V6: الحصص · الاختبارات). Loaded only when the active role is teacher.
import { useState } from 'react';
import { createUnsentStore, useLeaveGuard } from '../../features/attendance/leave-guard.tsx';
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider, useRouter } from '../../platform/router/react.tsx';
import { TeacherPages } from './pages.tsx';
import { SESSIONS_PATH } from './sessions-api.ts';

const DESTINATIONS: readonly Destination[] = [
  {
    path: '/',
    label: strings.tabs.sessions,
    icon: 'sessions',
    empty: strings.empty.teacherSessions,
    below: SESSIONS_PATH,
  },
  { path: '/exams', label: strings.tabs.exams, icon: 'exams', empty: strings.empty.exams },
];

export default function TeacherLayout(props: RoleLayoutProps) {
  // Above every page, so each way out of an unsent list passes here.
  const [unsent] = useState(createUnsentStore);
  const { history, sheet, ...guarded } = useLeaveGuard(unsent, props, useRouter());
  return (
    <RouterProvider history={history}>
      <RoleShell
        {...props}
        {...guarded}
        destinations={DESTINATIONS}
        wide="tabs"
        pages={{
          '/': {
            ownTitle: true,
            content: (
              <TeacherPages
                api={props.api}
                unsent={unsent}
                onChunkFailure={guarded.onChunkFailure}
              />
            ),
          },
        }}
      />
      {sheet}
    </RouterProvider>
  );
}
