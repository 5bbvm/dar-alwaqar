// Keeps the choices of an attendance list that was not sent (T2.2): every way out of its page asks first. The
// ways are those of the admin's slips (D-125): links and redirects go through a guarded history, Back through
// `holdBack`, sign-out and the role switch through wrapped actions, and closing the tab through the browser's
// own question. A new version of the app, and the reload after a failed download, wait too. An evaluation that was
// not saved is kept the same way (T2.4).
import type { Role } from '@dar-alwaqar/shared';
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { usePath } from '../../platform/router/react.tsx';
import { holdBack, type RouterHistory } from '../../platform/router/router.ts';
import { LazySheet } from '../shell/lazy-sheet.tsx';
import type { RoleLayoutProps, SessionAction } from '../shell/types.ts';
import { loadLeaveSheet } from './load.ts';

/** What the page holds that would be lost. */
export interface Unsent {
  /** Back was pressed; true when the page used it itself, such as to close its own question. */
  readonly onBack: () => boolean;
  /** The choices are on their way: nothing leaves before the answer. */
  readonly sending: boolean;
  /** The words of the question before leaving; without them, those of an attendance list. */
  readonly question?: LeaveQuestion;
}
export interface LeaveQuestion {
  readonly title: string;
  readonly body: string;
  readonly leave: string;
}
export interface UnsentStore {
  readonly get: () => Unsent | null;
  readonly set: (unsent: Unsent | null) => void;
  readonly subscribe: (listener: () => void) => () => void;
}

export function createUnsentStore(): UnsentStore {
  let current: Unsent | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (unsent) => {
      current = unsent;
      for (const listener of listeners) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

/** Until no sending is on its way. */
const answered = (unsent: UnsentStore): Promise<void> =>
  new Promise((resolve) => {
    const check = (): boolean => {
      if (unsent.get()?.sending === true) return false;
      resolve();
      return true;
    };
    if (check()) return;
    const stop = unsent.subscribe(() => {
      if (check()) stop();
    });
  });

type Leaving = { readonly to: string } | { readonly act: SessionAction };
type Guarded = Pick<RoleLayoutProps, 'onSignOut' | 'onSwitchRole' | 'onChunkFailure'>;
type Given = Guarded & Pick<RoleLayoutProps, 'holdUpdates'>;

export function useLeaveGuard(
  unsent: UnsentStore,
  { onSignOut, onSwitchRole, onChunkFailure, holdUpdates }: Given,
  /** What the ways out lead to: the app's history, or one that is guarded already. */
  outer: RouterHistory,
): Guarded & { readonly history: RouterHistory; readonly sheet: ReactNode } {
  const path = usePath();
  /** Where the page was opened from: Back leads there, also when the page's entry is held. */
  const [visit, setVisit] = useState({ path, from: '/' });
  if (visit.path !== path) setVisit({ path, from: visit.path });
  const { from } = visit;
  const risky = useSyncExternalStore(unsent.subscribe, unsent.get) !== null;
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /** A confirmed sign-out or role switch replaces the page: the browser must not ask again. */
  const [confirmed] = useState({ current: false });
  /** Back is held: whatever leaves the page takes the held entry's place, so Back never returns to it. */
  const [holding] = useState({ current: false });

  const history = useMemo<RouterHistory>(() => {
    const change = (method: 'push' | 'replace') => (to: string) => {
      const now = unsent.get();
      if (now === null) outer[holding.current ? 'replace' : method](to);
      // While the choices are on their way the page waits for the answer; the busy button says so.
      else if (!now.sending) setLeaving({ to });
    };
    return { ...outer, push: change('push'), replace: change('replace') };
  }, [outer, unsent, holding]);

  // Once held, held until the page is left: taking the entry back is a navigation of its own, which could
  // undo the one that leaves.
  const [heldOn, setHeldOn] = useState<string | null>(null);
  if (heldOn === null ? risky : heldOn !== path) setHeldOn(risky ? path : null);
  useEffect(() => {
    if (heldOn === null) return;
    const release = holdBack(window, () => {
      const now = unsent.get();
      if (now === null) outer.replace(from);
      // Back closes this question too, and never changes what it asks about.
      else if (!now.onBack() && !confirmed.current) {
        setLeaving((asked) => (asked === null ? { to: from } : null));
      }
    });
    holding.current = true;
    return () => {
      holding.current = false;
      release({ keepEntry: true });
    };
  }, [heldOn, unsent, outer, holding, confirmed, from]);

  useEffect(() => (risky ? holdUpdates() : undefined), [risky, holdUpdates]);

  useEffect(() => {
    if (!risky) return;
    const ask = (event: BeforeUnloadEvent): void => {
      if (confirmed.current) return;
      event.preventDefault();
      // Older engines ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [risky, confirmed]);

  /** The account sheet closes on null, and only then the question opens, so two sheets never meet. */
  const guard = async (act: SessionAction): ReturnType<SessionAction> => {
    await answered(unsent);
    if (unsent.get() === null) return act();
    setTimeout(() => setLeaving({ act }), 0);
    return null;
  };

  const leave: SessionAction = async () => {
    if (leaving === null) return null;
    if ('to' in leaving) {
      unsent.set(null);
      setLeaving(null);
      // In place of the held entry, so Back never returns to it.
      outer.replace(leaving.to);
      return null;
    }
    confirmed.current = true;
    // Only a failure comes back; the choices are still here then.
    const message = await leaving.act();
    confirmed.current = false;
    return message;
  };

  return {
    history,
    onSignOut: () => guard(onSignOut),
    onSwitchRole: (role: Role) => guard(() => onSwitchRole(role)),
    onChunkFailure: () => (unsent.get() === null ? onChunkFailure() : false),
    sheet:
      leaving === null ? null : (
        <LazySheet
          load={loadLeaveSheet}
          sheetProps={{
            question: unsent.get()?.question,
            onLeave: leave,
            onStay: () => setLeaving(null),
          }}
          onChunkFailure={() => false}
          onFailed={() => setLeaving(null)}
        />
      ),
  };
}
