// The teacher layout (T0.7 design §4, design V6: الحصص · الاختبارات). Loaded only when the active role is teacher.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { CalendarDays, ClipboardCheck } from '../../ui/icons.ts';

const DESTINATIONS: readonly Destination[] = [
  {
    path: '/',
    label: strings.tabs.sessions,
    icon: CalendarDays,
    empty: strings.empty.teacherSessions,
  },
  { path: '/exams', label: strings.tabs.exams, icon: ClipboardCheck, empty: strings.empty.exams },
];

export default function TeacherLayout(props: RoleLayoutProps) {
  return <RoleShell {...props} destinations={DESTINATIONS} wide="tabs" />;
}
