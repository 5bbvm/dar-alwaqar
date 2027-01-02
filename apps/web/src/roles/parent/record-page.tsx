// A child's record (T3.3, screen 10): every class with its status, grades and note, the newest first. It loads when it is
// first opened (`record-lazy.tsx`).
import { useCallback, useEffect, useRef, useState } from 'react';
import { failureMessage, MessageAlert } from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import { Button } from '../../ui/button.tsx';
import { Skeleton } from '../../ui/skeleton.tsx';
import {
  type Child,
  type Entry,
  type FamilyState,
  type Requests,
  readRecord,
} from './family-data.ts';
import { CARD, ChildPage, ClassEntry } from './family-page.tsx';
import { PageFailure } from './page-failure.tsx';
import { onTop, type Paged } from './paging.ts';
import { inboxStrings, familyStrings as text } from './strings.ts';

export interface RecordProps {
  readonly api: Requests;
  readonly state: FamilyState;
}

export function RecordPage({ api, state }: RecordProps) {
  /** The retry above the page reads the record again too: one message, one button. */
  const [round, setRound] = useState(0);
  const reload = () => {
    state.reload();
    setRound((before) => before + 1);
  };
  return (
    // By child: nothing of one is ever shown under the name of another.
    <ChildPage state={{ ...state, reload }}>
      {(child) => (
        <Record
          key={child.studentId}
          api={api}
          child={child}
          round={round}
          told={state.failure !== null}
          onGone={state.reload}
        />
      )}
    </ChildPage>
  );
}

const idOf = ({ sessionId }: Entry): string => sessionId;

/** Read when it opens and when the app comes back. What was there stays when that fails. */
function useRecord(api: Requests, studentId: string, round: number, onGone: () => void) {
  const [{ held, failure }, setState] = useState<{
    readonly held: Paged<Entry> | null;
    readonly failure: ShellMessage | null;
  }>({ held: null, failure: null });
  /** What an answer is compared with when it arrives. */
  const [own] = useState(() => ({ held: null as Paged<Entry> | null, reads: 0, onGone }));
  useEffect(() => {
    own.onGone = onGone;
  }, [own, onGone]);

  const fetchPage = useCallback(
    async (before?: string): Promise<Paged<Entry> | ShellMessage> => {
      const result = await readRecord(api, studentId, before);
      if (result.ok) return { rows: result.data.sessions, next: result.data.next };
      // Unlinked meanwhile: the list of children knows, and the child goes.
      if (result.failure.kind === 'problem' && result.failure.code === 'not_found') own.onGone();
      return failureMessage(result.failure);
    },
    [api, studentId, own],
  );
  const show = useCallback(
    (next: Paged<Entry>) => {
      own.held = next;
      setState({ held: next, failure: null });
    },
    [own],
  );
  const read = useCallback(async (): Promise<void> => {
    own.reads += 1;
    const mine = own.reads;
    setState((before) => ({ ...before, failure: null }));
    const page = await fetchPage();
    if (mine !== own.reads) return;
    if ('rows' in page) show(onTop(page, own.held, idOf));
    else setState((before) => ({ ...before, failure: page }));
  }, [own, fetchPage, show]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new round is the trigger.
  useEffect(() => {
    void read();
    const back = () => {
      if (document.visibilityState === 'visible') void read();
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [read, round]);

  /** The next page; the message when it failed. */
  const older = async (): Promise<ShellMessage | null> => {
    const before = own.held?.next;
    if (before === null || before === undefined) return null;
    const page = await fetchPage(before);
    if (!('rows' in page)) return page;
    // The list may have changed meanwhile: the answer belongs below the place it was asked for.
    if (own.held?.next === before) {
      show({ rows: [...own.held.rows, ...page.rows], next: page.next });
    }
    return null;
  };
  return { held, failure, read, older };
}

function Record({
  api,
  child: { studentId, gender },
  round,
  told,
  onGone,
}: {
  readonly api: Requests;
  readonly child: Child;
  readonly round: number;
  /** The page already shows a failure, with its retry. */
  readonly told: boolean;
  readonly onGone: () => void;
}) {
  const { held, failure, read, older } = useRecord(api, studentId, round, onGone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ShellMessage | null>(null);
  const list = useRef<HTMLOListElement>(null);
  /** Where the page begins that was asked for last. */
  const [asked, setAsked] = useState(0);

  // The last page takes the button away: the focus goes to the first class that came, not nowhere.
  const ended = held !== null && held.next === null && held.rows.length > asked;
  useEffect(() => {
    const { activeElement, body } = document;
    if (ended && asked > 0 && (activeElement === null || activeElement === body)) {
      (list.current?.children[asked] as HTMLElement | undefined)?.focus({ preventScroll: true });
    }
  }, [ended, asked]);

  const failed =
    failure === null || told ? null : <PageFailure message={failure} onRetry={() => void read()} />;
  if (held === null) return failed ?? (failure === null ? <Skeleton /> : null);
  const { rows, next } = held;
  const more = async (): Promise<void> => {
    setBusy(true);
    setAsked(rows.length);
    setError(await older());
    setBusy(false);
  };
  return (
    <>
      {failed}
      {rows.length === 0 ? <p className="text-ink-muted">{text.noLast}</p> : null}
      <ol ref={list} className="flex flex-col gap-2">
        {rows.map((entry) => (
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
          onClick={() => void more()}
        >
          {inboxStrings.older}
        </Button>
      )}
    </>
  );
}
