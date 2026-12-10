// The parent layout (T0.7 design §4, design V6: الرئيسية · السجل · النتائج · التواصل). Loaded only when the active role is parent.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { Award, BookOpen, House, Phone } from '../../ui/icons.ts';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: House, empty: strings.empty.parentHome },
  { path: '/record', label: strings.tabs.record, icon: BookOpen, empty: strings.empty.record },
  { path: '/results', label: strings.tabs.results, icon: Award, empty: strings.empty.results },
  { path: '/contact', label: strings.tabs.contact, icon: Phone, empty: strings.empty.contact },
];

export default function ParentLayout(props: RoleLayoutProps) {
  return <RoleShell {...props} destinations={DESTINATIONS} wide="tabs" />;
}
