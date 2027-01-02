// A child's record (T3.3, screen 10): every class with its status, grades and note, the newest first.
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  failureMessage,
  type Loaded,
  LoadFailure,
  MessageAlert,
} from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { Schemas } from '../../platform/api/client.ts';
import { Button } from '../../ui/button.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import { type Child, type FamilyState, type Requests, readRecord } from './family-data.ts';
import { CARD, ChildPage, ClassEntry } from './family-page.tsx';
import { inboxStrings, familyStrings as text } from './strings.ts';

export function RecordPage({
  api,
  state,
}: {
  readonly api: Requests;
  readonly state: FamilyState;
}) {
  return (
    // By child: nothing of one is ever shown under the name of another.
    <ChildPage state={state}>
      {(child) => <Record key={child.studentId} api={api} child={child} />}
    </ChildPage>
  );
}

function Record({
  api,
  child: { studentId, gender },
}: {
  readonly api: Requests;
  readonly child: Child;
}) {
  const [record, setRecord] = useState<Loaded<Schemas['ChildRecord']>>({ status: 'loading' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  const rows = useRef<HTMLOListElement>(null);
  /** Where the page begins that was asked for last. */
  const [asked, setAsked] = useState(0);

  const read = useCallback(async (): Promise<void> => {
    setRecord({ status: 'loading' });
    const result = await readRecord(api, studentId);
    setRecord(
      result.ok
        ? { status: 'ready', data: result.data }
        : { status: 'failed', message: failureMessage(result.failure) },
    );
  }, [api, studentId]);
  useEffect(() => {
    void read();
  }, [read]);

  // The last page takes the button away: the focus goes to the first class that came, not nowhere.
  const data = record.status === 'ready' ? record.data : null;
  const ended = data !== null && data.next === null && data.sessions.length > asked;
  useEffect(() => {
    const { activeElement, body } = document;
    if (ended && asked > 0 && (activeElement === null || activeElement === body)) {
      (rows.current?.children[asked] as HTMLElement | undefined)?.focus({ preventScroll: true });
    }
  }, [ended, asked]);

  if (record.status === 'failed') {
    return <LoadFailure message={record.message} onRetry={() => void read()} />;
  }
  if (data === null) return <Skeleton />;
  const { sessions, next } = data;
  if (sessions.length === 0) return <p className="text-ink-muted">{text.noLast}</p>;
  const older = async (before: string): Promise<void> => {
    setBusy(true);
    setAsked(sessions.length);
    const result = await readRecord(api, studentId, before);
    setBusy(false);
    setError(result.ok ? null : failureMessage(result.failure));
    if (!result.ok) return;
    setRecord({
      status: 'ready',
      data: { sessions: [...sessions, ...result.data.sessions], next: result.data.next },
    });
  };
  return (
    <>
      <ol ref={rows} className="flex flex-col gap-2">
        {sessions.map((entry) => (
          <li key={entry.sessionId} tabIndex={-1} className={CARD}>
            <ClassEntry entry={entry} gender={gender} />
          </li>
        ))}
      </ol>
      {error === null ? null : <MessageAlert message={error} />}
      {next === null ? null : (
        <Button
          variant="secondary"
          block
          busy={busy}
          busyLabel={inboxStrings.older}
          onClick={() => void older(next)}
        >
          {inboxStrings.older}
        </Button>
      )}
    </>
  );
}
