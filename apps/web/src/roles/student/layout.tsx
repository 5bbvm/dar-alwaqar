// The student layout (T0.7 design §4, design V6: الرئيسية · النتائج). Loaded only when the active role is student.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Award, House } from '../../ui/icons.ts';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: House, empty: strings.empty.studentHome },
  { path: '/results', label: strings.tabs.results, icon: Award, empty: strings.empty.results },
];

export default function StudentLayout(props: RoleLayoutProps) {
  return <RoleShell {...props} destinations={DESTINATIONS} wide="tabs" />;
}
