// The parent layout (T0.7 design §4, design V6: الرئيسية · السجل · النتائج · التواصل). Loaded only when the active role is parent.
import { type Destination, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { InboxPanel } from './inbox.tsx';
import { useInbox } from './inbox-data.ts';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: 'home', empty: strings.empty.parentHome },
  { path: '/record', label: strings.tabs.record, icon: 'record', empty: strings.empty.record },
  { path: '/results', label: strings.tabs.results, icon: 'results', empty: strings.empty.results },
  { path: '/contact', label: strings.tabs.contact, icon: 'contact', empty: strings.empty.contact },
];

export default function ParentLayout(props: RoleLayoutProps) {
  const inbox = useInbox(props.api);
  return (
    <RoleShell
      {...props}
      destinations={DESTINATIONS}
      wide="tabs"
      inbox={{ unseen: inbox.unseen, content: <InboxPanel state={inbox} /> }}
    />
  );
}
