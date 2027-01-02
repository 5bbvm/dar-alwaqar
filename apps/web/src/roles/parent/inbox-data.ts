// The parent's inbox (T3.1): one copy for the bell's dot and the page. It is read when the app opens, when the page
// opens and when the app comes back to the front. What was shown is marked by its IDs, never by a time (D-139).
import { useCallback, useEffect, useState } from 'react';
import type { Loaded } from '../../features/shell/failure.tsx';
import { failureMessage } from '../../features/shell/failure.tsx';
import { useRead } from '../../features/shell/read.ts';
import type { RoleLayoutProps, ShellMessage } from '../../features/shell/types.ts';
import type { ApiResult, Schemas } from '../../platform/api/client.ts';

type Requests = Pick<RoleLayoutProps['api'], 'request'>;
export type Inbox = Schemas['Inbox'];
export type InboxNotice = Inbox['notices'][number];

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

export interface InboxState {
  /** Every page that was read so far, as one. */
  readonly inbox: Loaded<Inbox>;
  readonly unseen: boolean;
  readonly reload: () => Promise<unknown>;
  /** The next page; the message when it failed. */
  readonly older: () => Promise<ShellMessage | null>;
  /** These were shown. A failure is not worth a message: they stay new for the next visit. */
  readonly markShown: (notices: readonly InboxNotice[]) => Promise<void>;
}

export function useInbox(api: Requests): InboxState {
  const read = useCallback(() => readPage(api), [api]);
  const { state: inbox, reload, show } = useRead(read);
  const data = inbox.status === 'ready' ? inbox.data : null;
  /** The last answer to a mark counts until the inbox is read again. */
  const [marked, setMarked] = useState<{ readonly of: Inbox; readonly unseen: boolean } | null>(
    null,
  );

  // Someone who has read further back is not taken to the top again.
  const further = data !== null && data.notices.length > PAGE;
  useEffect(() => {
    const back = async (): Promise<void> => {
      if (document.visibilityState !== 'visible' || further) return;
      const result = await readPage(api);
      // Without an answer, what is there stays.
      if (result.ok) show(result.data);
    };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [api, show, further]);

  const older = async (): Promise<ShellMessage | null> => {
    if (data === null || data.next === null) return null;
    const result = await readPage(api, data.next);
    if (!result.ok) return failureMessage(result.failure);
    const { notices, next, unseen } = result.data;
    show({ notices: [...data.notices, ...notices], next, unseen });
    return null;
  };

  const markShown = useCallback(
    async (notices: readonly InboxNotice[]): Promise<void> => {
      if (data === null) return;
      const ids = notices.map(({ noticeId }) => noticeId);
      const result = await mark(api, ids);
      if (result.ok) setMarked({ of: data, unseen: result.data.unseen });
    },
    [api, data],
  );

  return {
    inbox,
    unseen: marked !== null && marked.of === data ? marked.unseen : data?.unseen === true,
    reload,
    older,
    markShown,
  };
}

/** One page of the server's. */
const PAGE = 30;
