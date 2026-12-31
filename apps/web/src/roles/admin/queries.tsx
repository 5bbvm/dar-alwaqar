// How the admin's screens read data (D-118): TanStack Query, in the admin's own chunks only. A read
// happens when a screen asks for it: no retry, no polling, no read on focus or reconnect. Nothing
// outlives the screens that show it (gcTime 0), so no personal data stays in memory after sign-out.
// A screen that keeps data longer must also clear it when the layout goes.
import {
  type InfiniteData,
  QueryClient,
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { type ReactNode, useCallback, useState } from 'react';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { ApiFailure, ApiResult } from '../../platform/api/client.ts';
import { problemMessage, strings } from '../../platform/i18n/strings.ts';

/** What a failed read or action shows: the code's message, with the request ID when unexpected. */
export function failureMessage(failure: ApiFailure): ShellMessage {
  if (failure.kind === 'network') return { text: strings.errors.offline };
  if (failure.code === undefined) {
    return { text: strings.errors.unexpected, requestId: failure.requestId };
  }
  const text = problemMessage(failure.code);
  return text === strings.errors.unexpected ? { text, requestId: failure.requestId } : { text };
}

export type Loaded<T> =
  | { readonly status: 'loading' }
  | { readonly status: 'ready'; readonly data: T }
  | { readonly status: 'failed'; readonly message: ShellMessage };

/** Carries the API's typed failure through the library, which expects a rejected promise. */
class ReadError extends Error {
  readonly failure: ApiFailure;
  constructor(failure: ApiFailure) {
    super('read failed');
    this.failure = failure;
  }
}

const createAdminQueryClient = () =>
  new QueryClient({
    defaultOptions: {
      queries: {
        gcTime: 0,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
        // Offline, a read fails and says so, instead of waiting without a word.
        networkMode: 'always',
      },
    },
  });

/** One client per layout, so a new session or role never meets an earlier one's data. */
export function AdminQueries({ children }: { readonly children: ReactNode }) {
  const [client] = useState(createAdminQueryClient);
  return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
}

/**
 * One read, shared by every screen that uses the same key, and re-runnable. A reload always sends a
 * new request and drops a running one, so an answer from before a change never overwrites a fresh one. While it reloads, what was read
 * stays on screen; after a failure, the skeleton shows again.
 */
export function useRead<T>(
  key: string,
  read: () => Promise<ApiResult<T>>,
  enabled = true,
): { readonly state: Loaded<T>; readonly reload: () => Promise<void> } {
  const { data, error, isFetching, refetch } = useQuery<T, ReadError>({
    queryKey: [key],
    queryFn: async () => {
      const result = await read();
      if (!result.ok) throw new ReadError(result.failure);
      return result.data;
    },
    enabled,
  });
  const client = useQueryClient();
  const reload = useCallback(async (): Promise<void> => {
    // Alone, `refetch` joins a first read that is still running instead of replacing it.
    await client.cancelQueries({ queryKey: [key], exact: true });
    await refetch();
  }, [client, key, refetch]);
  if (error !== null && !isFetching) {
    return { state: { status: 'failed', message: failureMessage(error.failure) }, reload };
  }
  if (error !== null || data === undefined) return { state: { status: 'loading' }, reload };
  return { state: { status: 'ready', data }, reload };
}

/** Sends a read on screen again, from outside the part that shows it; a running one is dropped, as above. */
export function useReload(key: string): () => void {
  const client = useQueryClient();
  return useCallback(() => {
    const query = { queryKey: [key], exact: true };
    void client.cancelQueries(query).then(() => client.refetchQueries(query));
  }, [client, key]);
}

export interface PagedRead<T> {
  readonly state: Loaded<readonly T[]>;
  /** The rows belong to an earlier search; the new one is on its way. */
  readonly stale: boolean;
  readonly more: boolean;
  readonly loadingMore: boolean;
  /** The next page failed; the pages already read stay on screen. */
  readonly moreFailed: ShellMessage | null;
  readonly loadMore: () => void;
  readonly reload: () => void;
}

/**
 * A list read page by page. While the search changes, the old rows stay, so nothing flickers; another
 * `scope` (a different list) never shows the previous list's rows.
 */
export function usePagedRead<T>(
  scope: string,
  search: string,
  read: (offset: number) => Promise<ApiResult<T>>,
  /** The next page's offset, or undefined at the end. */
  next: (pages: readonly T[]) => number | undefined,
): PagedRead<T> {
  const query = useInfiniteQuery<
    T,
    ReadError,
    InfiniteData<T, number>,
    readonly [string, string],
    number
  >({
    queryKey: [scope, search],
    queryFn: async ({ pageParam }) => {
      const result = await read(pageParam);
      if (!result.ok) throw new ReadError(result.failure);
      return result.data;
    },
    initialPageParam: 0,
    getNextPageParam: (_last, pages) => next(pages),
    placeholderData: (previous, before) => (before?.queryKey[0] === scope ? previous : undefined),
  });
  const { data, error, isFetching, isPlaceholderData, isFetchingNextPage } = query;
  const actions = {
    stale: isPlaceholderData,
    more: query.hasNextPage && !isPlaceholderData,
    loadingMore: isFetchingNextPage,
    loadMore: () => void query.fetchNextPage(),
    reload: () => void query.refetch(),
  };
  const failed = error === null || isFetching ? null : failureMessage(error.failure);
  if (data !== undefined) {
    return { ...actions, state: { status: 'ready', data: data.pages }, moreFailed: failed };
  }
  return {
    ...actions,
    state: failed === null ? { status: 'loading' } : { status: 'failed', message: failed },
    moreFailed: null,
  };
}
