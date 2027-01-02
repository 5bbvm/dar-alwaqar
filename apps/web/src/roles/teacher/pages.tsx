// The teacher's home (T2.2, D-134): today's sessions, one of them under its own address, or the
// evaluation of one of its students (T2.4).
import { useEffect, useMemo } from 'react';
import { loadEvaluationPage } from '../../features/attendance/evaluation/load.ts';
import type { UnsentStore } from '../../features/attendance/leave-guard.tsx';
import { loadSessionPage, prepareSessionPage } from '../../features/attendance/load.ts';
import { LazyPage } from '../../features/shell/lazy-page.tsx';
import type { RoleLayoutProps } from '../../features/shell/types.ts';
import { usePath, useRouter } from '../../platform/router/react.tsx';
import { pathOf, sessionAt } from './sessions-api.ts';
import { SessionsPage } from './sessions-page.tsx';
import { sessionStrings } from './strings.ts';

const BACK = { to: '/', label: sessionStrings.back };

export interface PageProps extends Pick<RoleLayoutProps, 'api' | 'onChunkFailure'> {
  readonly unsent: UnsentStore;
}

export function TeacherPages(props: PageProps) {
  const path = usePath();
  const router = useRouter();
  const at = useMemo(() => sessionAt(path), [path]);
  const unknown = at === null && path !== '/';
  useEffect(() => {
    if (unknown) router.replace('/');
  }, [unknown, router]);
  useEffect(prepareSessionPage, []);
  if (at === null) return <SessionsPage {...props} />;
  const session = pathOf(at);
  const evaluationPath = (studentId: string): string => `${session}/${studentId}`;
  // Another session starts afresh: no choice may pass to another list.
  if (at.studentId !== null) {
    return (
      <LazyPage
        key={`${session}/`}
        title={sessionStrings.title}
        load={loadEvaluationPage}
        pageProps={{
          api: props.api,
          unsent: props.unsent,
          role: 'teacher',
          at,
          studentId: at.studentId,
          pathTo: evaluationPath,
          back: { to: session, label: sessionStrings.backToSession },
        }}
        onChunkFailure={props.onChunkFailure}
      />
    );
  }
  return (
    <LazyPage
      key={session}
      title={sessionStrings.title}
      load={loadSessionPage}
      pageProps={{
        ...props,
        at,
        evaluationPath,
        role: 'teacher',
        title: sessionStrings.title,
        back: BACK,
      }}
      onChunkFailure={props.onChunkFailure}
    />
  );
}
