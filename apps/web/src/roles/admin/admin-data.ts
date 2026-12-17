// The signed-in admin's security data (T0.7b design 4.6, 4.7): the active admins and the unseen
// security notices, each read through the app's API. Both live in the admin layout, so the bell's
// dot, the notices page and the settings page share one copy. There is no polling: the notices are
// read when the layout mounts and each time the notices page opens (design 4.6); the admins, once,
// when the notices or the settings page first opens.
import { useCallback, useEffect, useRef, useState } from 'react';
import type { ShellMessage } from '../../features/shell/types.ts';
import type {
  AdminList,
  Api,
  ApiFailure,
  ApiResult,
  NoticePage,
} from '../../platform/api/client.ts';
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

/**
 * One read, re-runnable. A later run wins: an answer that arrives after a newer request started is
 * dropped, so a slow first read never overwrites a fresh one.
 */
export function useRead<T>(read: () => Promise<ApiResult<T>>) {
  const [state, setState] = useState<Loaded<T>>({ status: 'loading' });
  const latest = useRef(0);
  const reload = useCallback(async (): Promise<void> => {
    const id = ++latest.current;
    setState((previous) => (previous.status === 'ready' ? previous : { status: 'loading' }));
    const result = await read();
    if (id !== latest.current) return;
    setState(
      result.ok
        ? { status: 'ready', data: result.data }
        : { status: 'failed', message: failureMessage(result.failure) },
    );
  }, [read]);
  return { state, reload };
}

/**
 * The active admins, read only when a page that names them first opens (the notices, the settings),
 * so the other admin screens stay at one read each (ARCHITECTURE §Performance, whole-PR review).
 */
export function useAdmins(api: Pick<Api, 'admins'>) {
  const { state, reload } = useRead<AdminList>(api.admins);
  const started = useRef(false);
  const ensureAdmins = useCallback((): void => {
    if (started.current) return;
    started.current = true;
    void reload();
  }, [reload]);
  return { admins: state, reloadAdmins: reload, ensureAdmins };
}

export interface NoticesState {
  readonly notices: Loaded<NoticePage>;
  /** The bell's dot: only for a successful read with notices; a failed read never claims either. */
  readonly unseen: boolean;
  readonly reload: () => Promise<void>;
  /** Marks everything shown as seen, then reads the next page. Resolves with a failure message. */
  readonly markSeen: () => Promise<ShellMessage | null>;
}

export function useNotices(api: Pick<Api, 'notices' | 'noticesSeen'>): NoticesState {
  const { state, reload } = useRead<NoticePage>(api.notices);
  useEffect(() => {
    void reload();
  }, [reload]);

  const markSeen = useCallback(async (): Promise<ShellMessage | null> => {
    if (state.status !== 'ready') return null;
    const last = state.data.notices.at(-1);
    if (last === undefined) return null;
    // Only what was shown is marked (D-096): the last shown notice's ID, never a later one.
    const result = await api.noticesSeen(last.id);
    if (!result.ok) return failureMessage(result.failure);
    await reload();
    return null;
  }, [api, state, reload]);

  return {
    notices: state,
    unseen: state.status === 'ready' && state.data.notices.length > 0,
    reload,
    markSeen,
  };
}
