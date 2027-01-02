// The parent's inbox (T3.1): one copy for the bell's dot and the page. It is read when the app opens, when the page
// opens and when the app comes back to the front. What was shown is marked by its IDs, never by a time (D-139).
import { useCallback, useEffect, useState } from 'react';
import { failureMessage } from '../../features/shell/failure.tsx';
import type { RoleLayoutProps, ShellMessage } from '../../features/shell/types.ts';
import type { ApiResult, Schemas } from '../../platform/api/client.ts';

type Requests = Pick<RoleLayoutProps['api'], 'request'>;
type Inbox = Schemas['Inbox'];
export type InboxNotice = Inbox['notices'][number];

/** The most notices that the server marks in one request. */
const MARK_LIMIT = 30;

const readPage = (api: Requests, before?: string): Promise<ApiResult<Inbox>> =>
  api.request<Inbox>((client, init) =>
    client.GET('/api/inbox', {
      ...init,
      params: { query: before === undefined ? {} : { before } },
    }),
  );
const mark = (api: Requests, noticeIds: string[]): Promise<ApiResult<Schemas['InboxSeen']>> =>
  api.request<Schemas['InboxSeen']>((client, init) =>
    client.POST('/api/inbox/seen', { ...init, body: { noticeIds } }),
  );

interface Held {
  /** Every page that was read so far, as one; null before the first answer. */
  readonly list: Pick<Inbox, 'notices' | 'next'> | null;
  readonly unseen: boolean;
  /** Whether a read has succeeded since the page was opened. Nothing is marked before. */
  readonly current: boolean;
  readonly failure: ShellMessage | null;
}

export interface InboxState extends Held {
  /** Whether a notice is shown as new: also what this visit has marked, until the page is left. */
  readonly isNew: (notice: InboxNotice) => boolean;
  readonly retry: () => void;
  /** The next page; the message when it failed. */
  readonly older: () => Promise<ShellMessage | null>;
}

/** The newest page on top of the older ones that are on screen, so that nobody loses their place. */
function onTop(newest: Inbox, held: Held['list']): NonNullable<Held['list']> {
  const last = newest.notices.at(-1)?.noticeId;
  const at = held?.notices.findIndex(({ noticeId }) => noticeId === last) ?? -1;
  const below = at === -1 ? [] : (held?.notices.slice(at + 1) ?? []);
  return held === null || newest.next === null || below.length === 0
    ? newest
    : { notices: [...newest.notices, ...below], next: held.next };
}

export function useInbox(api: Requests, open: boolean): InboxState {
  const [held, setHeld] = useState<Held>({
    list: null,
    unseen: false,
    current: false,
    failure: null,
  });
  const [visible, setVisible] = useState(() => document.visibilityState === 'visible');
  /** What the answers are compared with when they arrive, and the IDs of this visit and of every stored mark. */
  const [own] = useState(() => ({
    list: null as Held['list'],
    /** As in the state, but known at once: the page opens with the old copy still in the state. */
    current: false,
    reads: 0,
    marks: 0,
    stored: 0,
    shown: new Set<string>(),
    marked: new Set<string>(),
  }));

  /** New, and not yet marked by this device. */
  const isUnknown = useCallback(
    ({ seen, noticeId }: InboxNotice): boolean =>
      !(seen || own.shown.has(noticeId) || own.marked.has(noticeId)),
    [own],
  );

  /** An answer from before a mark was stored knows nothing of it: only something else that is new counts then. */
  const unseenIn = useCallback(
    (answer: Inbox, storedBefore: number, before: boolean): boolean =>
      storedBefore === own.stored ? answer.unseen : before || answer.notices.some(isUnknown),
    [own, isUnknown],
  );

  const read = useCallback(
    async (keepPlace: boolean): Promise<void> => {
      own.reads += 1;
      const [mine, { stored }] = [own.reads, own];
      const result = await readPage(api);
      if (mine !== own.reads) return;
      if (!result.ok) {
        // What was there stays, and so does its dot.
        const failure = failureMessage(result.failure);
        setHeld((before) => (before.current ? before : { ...before, failure }));
        return;
      }
      const list = keepPlace ? onTop(result.data, own.list) : result.data;
      own.list = list;
      own.current = true;
      setHeld(({ unseen }) => ({
        list,
        unseen: unseenIn(result.data, stored, unseen),
        current: true,
        failure: null,
      }));
    },
    [api, own, unseenIn],
  );

  // At the start, and at every visit to the page.
  useEffect(() => {
    if (!open && own.reads > 0) return;
    own.shown.clear();
    own.current = false;
    setHeld((before) => ({ ...before, current: false, failure: null }));
    void read(false);
  }, [open, own, read]);

  useEffect(() => {
    const change = () => {
      const now = document.visibilityState === 'visible';
      setVisible(now);
      // An earlier visit's list is no place to keep.
      if (now) void read(open && own.current);
    };
    document.addEventListener('visibilitychange', change);
    return () => document.removeEventListener('visibilitychange', change);
  }, [open, own, read]);

  // Only what is on the screen of someone who can see it. Each once in a visit: a mark that did not arrive is
  // not worth a message, and is sent again at the next one. More than the server takes at
  // once go out one after the other: a stored mark changes the state, and the rest follows.
  useEffect(() => {
    if (!open || !visible || !own.current || held.list === null) return;
    const ids = held.list.notices
      .filter(isUnknown)
      .slice(0, MARK_LIMIT)
      .map(({ noticeId }) => noticeId);
    if (ids.length === 0) return;
    for (const id of ids) own.shown.add(id);
    own.marks += 1;
    const mine = own.marks;
    void mark(api, ids).then((result) => {
      if (!result.ok) return;
      own.stored += 1;
      for (const id of ids) own.marked.add(id);
      if (mine !== own.marks) return;
      // A notice that came while the mark was on its way keeps the dot.
      setHeld((before) => ({
        ...before,
        unseen: result.data.unseen || before.list?.notices.some(isUnknown) === true,
      }));
    });
  }, [api, open, visible, held, own, isUnknown]);

  const older = async (): Promise<ShellMessage | null> => {
    const before = own.list?.next;
    if (before === null || before === undefined) return null;
    const { stored } = own;
    const result = await readPage(api, before);
    if (!result.ok) return failureMessage(result.failure);
    // The list may have changed meanwhile: the answer belongs below the place it was asked for.
    if (own.list?.next !== before) return null;
    const list = {
      notices: [...own.list.notices, ...result.data.notices],
      next: result.data.next,
    };
    own.list = list;
    setHeld((now) => ({ ...now, list, unseen: unseenIn(result.data, stored, now.unseen) }));
    return null;
  };

  return {
    ...held,
    isNew: ({ seen, noticeId }) => own.shown.has(noticeId) || !(seen || own.marked.has(noticeId)),
    retry: () => {
      setHeld((before) => ({ ...before, failure: null }));
      void read(false);
    },
    older,
  };
}
