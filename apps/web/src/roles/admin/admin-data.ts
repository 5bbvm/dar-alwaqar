// The signed-in admin's security data (T0.7b design 4.6, 4.7): the active admins and the unseen
// security notices, each read through the app's API. Both live in the admin layout, so the bell's
// dot, the notices page and the settings page share one copy. There is no polling: the notices are
// read when the layout mounts and each time the notices page opens (design 4.6); the admins, once,
// when the notices or the settings page first opens.
import { useCallback, useState } from 'react';
import { failureMessage, type Loaded } from '../../features/shell/failure.tsx';
import type { ShellMessage } from '../../features/shell/types.ts';
import type { AdminList, Api, NoticePage } from '../../platform/api/client.ts';
import { useRead } from './queries.tsx';

/**
 * The active admins, read only when a page that names them first opens (the notices, the settings),
 * so the other admin screens stay at one read each (ARCHITECTURE §Performance, whole-PR review).
 */
export function useAdmins(api: Pick<Api, 'admins'>) {
  const [wanted, setWanted] = useState(false);
  const { state, reload } = useRead<AdminList>('admins', api.admins, wanted);
  const ensureAdmins = useCallback((): void => setWanted(true), []);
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
  const { state, reload } = useRead<NoticePage>('notices', api.notices);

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
