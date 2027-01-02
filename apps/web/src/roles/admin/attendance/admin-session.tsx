// One session's attendance for an admin (T2.3): the teacher's page, for every section and without a time limit.
// A class that nobody held is said so here.
import { useState } from 'react';
import type { UnsentStore } from '../../../features/attendance/leave-guard.tsx';
import { loadSessionPage } from '../../../features/attendance/load.ts';
import type { SessionAt } from '../../../features/attendance/session-api.ts';
import { LazyPage } from '../../../features/shell/lazy-page.tsx';
import { LazySheet } from '../../../features/shell/lazy-sheet.tsx';
import type { RoleLayoutProps } from '../../../features/shell/types.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { Button } from '../../../ui/button.tsx';
import { useToast } from '../../../ui/toast.tsx';
import { loadCalendarSheets } from '../calendar/closures-page.tsx';
import type { AccountEnd } from '../people/account-sheets.tsx';
import { pastPath } from './attendance-api.ts';
import { pastStrings as text } from './strings.ts';

interface Props extends Pick<RoleLayoutProps, 'api' | 'onChunkFailure'> {
  readonly at: SessionAt;
}

export function AdminSession({ unsent, ...props }: Props & { readonly unsent: UnsentStore }) {
  return (
    <LazyPage
      title={text.title}
      load={loadSessionPage}
      pageProps={{
        ...props,
        unsent,
        role: 'admin' as const,
        title: text.title,
        back: { to: pastPath(props.at.sectionId), label: text.title },
        other: (reload: () => void) => <NotHeld {...props} onDone={reload} />,
      }}
      onChunkFailure={props.onChunkFailure}
    />
  );
}

function NotHeld({ api, at, onChunkFailure, onDone }: Props & { readonly onDone: () => void }) {
  const toast = useToast();
  const [asking, setAsking] = useState(false);
  return (
    <>
      <Button block variant="secondary" onClick={() => setAsking(true)}>
        {text.notHeld}
      </Button>
      {asking ? (
        <LazySheet
          load={loadCalendarSheets}
          sheetProps={{
            api,
            action: { kind: 'notHeld' as const, sectionId: at.sectionId, session: at },
            onEnd: (how: AccountEnd) => {
              setAsking(false);
              if (how !== 'closed') onDone();
            },
          }}
          onChunkFailure={onChunkFailure}
          onFailed={() => {
            setAsking(false);
            toast(strings.errorScreen.title);
          }}
        />
      ) : null}
    </>
  );
}
