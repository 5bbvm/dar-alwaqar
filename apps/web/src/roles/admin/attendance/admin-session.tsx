// One session's attendance for an admin (T2.3): the teacher's page, for every section and without a time limit.
// A class that nobody held is said so here.
import { useState } from 'react';
import { loadEvaluationPage } from '../../../features/attendance/evaluation/load.ts';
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
import { pastPath, sessionPath } from './attendance-api.ts';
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
        evaluationPath: (studentId: string) => `${sessionPath(props.at)}/${studentId}`,
        title: text.title,
        back: { to: pastPath(props.at.sectionId), label: text.title },
        other: (reload: () => void) => <NotHeld {...props} onDone={reload} />,
      }}
      onChunkFailure={props.onChunkFailure}
    />
  );
}

/** One student's evaluation (T2.4, screen 53), also without a time limit. */
export function AdminEvaluation({
  api,
  at,
  studentId,
  unsent,
  onChunkFailure,
}: Props & { readonly studentId: string; readonly unsent: UnsentStore }) {
  const session = sessionPath(at);
  return (
    <LazyPage
      title={text.title}
      load={loadEvaluationPage}
      pageProps={{
        api,
        at,
        studentId,
        unsent,
        role: 'admin' as const,
        pathTo: (other: string) => `${session}/${other}`,
        back: { to: session, label: text.backToSession },
      }}
      onChunkFailure={onChunkFailure}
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
