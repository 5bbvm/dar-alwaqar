// The admin layout (T0.7 design §4, design V10: the rail holds all seven; phones get three tabs and «المزيد»). Loaded only when the active role is admin.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import {
  ChartColumn,
  ClipboardCheck,
  House,
  LayoutGrid,
  Megaphone,
  Settings,
  Users,
} from '../../ui/icons.ts';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: House, empty: strings.empty.adminHome },
  {
    path: '/sections',
    label: strings.tabs.sections,
    icon: LayoutGrid,
    empty: strings.empty.sections,
  },
  { path: '/people', label: strings.tabs.people, icon: Users, empty: strings.empty.people },
  { path: '/exams', label: strings.tabs.exams, icon: ClipboardCheck, empty: strings.empty.exams },
  {
    path: '/reports',
    label: strings.tabs.reports,
    icon: ChartColumn,
    empty: strings.empty.reports,
  },
  {
    path: '/announcements',
    label: strings.tabs.announcements,
    icon: Megaphone,
    empty: strings.empty.announcements,
  },
  {
    path: '/settings',
    label: strings.tabs.settings,
    icon: Settings,
    empty: strings.empty.settings,
  },
];

export default function AdminLayout(props: RoleLayoutProps) {
  return <RoleShell {...props} destinations={DESTINATIONS} wide="rail" phoneTabs={3} />;
}
