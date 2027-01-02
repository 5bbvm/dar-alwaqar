// The parent layout (T0.7 design §4, design V6, D-142: الرئيسية · السجل · التواصل). Loaded only when the active role is parent.
import { type Destination, INBOX_PATH, RoleShell } from '../../features/shell/role-shell.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { usePath } from '../../platform/router/react.tsx';
import { ContactPage } from './contact-page.tsx';
import { useFamily } from './family-data.ts';
import { HomePage } from './home-page.tsx';
import { InboxPanel } from './inbox.tsx';
import { useInbox } from './inbox-data.ts';
import { PushCard } from './push-card.tsx';
import { LazyRecord, usePreparedRecord } from './record-lazy.tsx';

const DESTINATIONS: readonly Destination[] = [
  { path: '/', label: strings.tabs.home, icon: 'home', empty: '' },
  { path: '/record', label: strings.tabs.record, icon: 'record', empty: '' },
  { path: '/contact', label: strings.tabs.contact, icon: 'contact', empty: '' },
];

export default function ParentLayout(props: RoleLayoutProps) {
  const path = usePath();
  const inbox = useInbox(props.api, path === INBOX_PATH);
  usePreparedRecord();
  const family = useFamily(props.api, path === INBOX_PATH ? null : path);
  return (
    <RoleShell
      {...props}
      destinations={DESTINATIONS}
      wide="tabs"
      pages={{
        '/': {
          content: (
            <>
              <PushCard push={props.push} />
              <HomePage state={family} />
            </>
          ),
        },
        '/record': {
          content: (
            <LazyRecord api={props.api} state={family} onChunkFailure={props.onChunkFailure} />
          ),
        },
        '/contact': { content: <ContactPage state={family} /> },
      }}
      inbox={{ unseen: inbox.unseen, content: <InboxPanel state={inbox} /> }}
    />
  );
}
