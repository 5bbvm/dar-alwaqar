// Keeps an admin from losing a login slip that was not printed (T1.3a, screen 23, D-125): every way out of the
// page asks first. Links and redirects go through a guarded history, Back through `holdBack`, sign-out and
// the role switch through wrapped actions, and closing the tab through the browser's own question. A new
// version of the app, and the reload after a failed download, wait too. An admin's setup code is shown from
// here, above every page, and nothing leaves before it was read (T1.3c).
import type { Role } from '@dar-alwaqar/shared';
import { type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { LazySheet } from '../../features/shell/lazy-sheet.tsx';
import type { RoleLayoutProps, ShellMessage } from '../../features/shell/types.ts';
import { loadChunk } from '../../platform/pwa/chunk.ts';
import { usePath, useRouter } from '../../platform/router/react.tsx';
import { holdBack, type RouterHistory } from '../../platform/router/router.ts';
import { atRisk, type SlipStore, unprinted } from './slips.ts';

export const PEOPLE_PATH = '/people';
/** One address for the whole flow, so nothing inside it is a navigation, and it never names a person. */
export const ADD_PATH = '/people/new';

type SessionActionResult = Promise<ShellMessage | null>;
/** What the admin wanted to do when the slips held them back. */
type Leaving = { readonly to: string } | { readonly act: () => SessionActionResult };

type Guarded = Pick<RoleLayoutProps, 'onSignOut' | 'onSwitchRole' | 'onChunkFailure'>;
type Given = Guarded & Pick<RoleLayoutProps, 'holdUpdates'>;

/** Here before a code is asked for (members/section.tsx). */
const loadCodeSheet = () => loadChunk(() => import('./setup-code-sheet.tsx'));
/** The sheet comes with the adding screens, which are already here whenever a slip is. */
const loadLeaveSheet = () =>
  loadChunk(() => import('./people/add.tsx')).then((module) => ({ default: module.LeaveSheet }));

export function useSlipGuard(
  slips: SlipStore,
  { onSignOut, onSwitchRole, onChunkFailure, holdUpdates }: Given,
): Guarded & { readonly history: RouterHistory; readonly sheet: ReactNode } {
  const outer = useRouter();
  const path = usePath();
  const state = useSyncExternalStore(slips.subscribe, slips.get);
  const [leaving, setLeaving] = useState<Leaving | null>(null);
  /** A confirmed sign-out or role switch replaces the page: the browser must not ask again. */
  const [confirmed] = useState({ current: false });
  /** Back is held: whatever leaves the page takes the held entry's place, so Back never returns to it. */
  const [holding] = useState({ current: false });

  const history = useMemo<RouterHistory>(() => {
    const change = (method: 'push' | 'replace') => (to: string) => {
      const now = slips.get();
      if (to === ADD_PATH || !atRisk(now)) outer[holding.current ? 'replace' : method](to);
      // While someone is being created the page waits for the answer; the busy button says so.
      else if (!now.sending && now.codes.length === 0) setLeaving({ to });
    };
    return { ...outer, push: change('push'), replace: change('replace') };
  }, [outer, slips, holding]);

  const risky = atRisk(state);
  // Once held, held until the page is left: taking the entry back is a navigation of its own, which could
  // undo the one that leaves.
  const [held, setHeld] = useState(false);
  if (path === ADD_PATH ? risky && !held : held) setHeld(!held);
  useEffect(() => {
    if (!held) return;
    const release = holdBack(window, () => {
      const now = slips.get();
      if (!atRisk(now)) outer.replace(PEOPLE_PATH);
      else if (!now.sending && now.codes.length === 0) setLeaving({ to: PEOPLE_PATH });
    });
    holding.current = true;
    return () => {
      holding.current = false;
      release({ keepEntry: true });
    };
  }, [held, slips, outer, holding]);

  // On any other page only the code holds Back, and its entry goes with it.
  const codeAlone = state.codes.length > 0 && !held;
  useEffect(() => {
    if (!codeAlone) return;
    const release = holdBack(window);
    return () => release();
  }, [codeAlone]);

  useEffect(() => {
    if (path !== ADD_PATH) slips.departed();
  }, [path, slips]);

  useEffect(() => (risky ? holdUpdates() : undefined), [risky, holdUpdates]);

  useEffect(() => {
    if (!risky) return;
    const ask = (event: BeforeUnloadEvent): void => {
      if (confirmed.current || !atRisk(slips.get())) return;
      event.preventDefault();
      // Older engines ask only when a return value is set.
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', ask);
    return () => window.removeEventListener('beforeunload', ask);
  }, [risky, slips, confirmed]);

  /** The account sheet closes on null, and only then the question opens, so two sheets never meet. */
  const guard = async (act: () => SessionActionResult): SessionActionResult => {
    await slips.settled();
    if (!atRisk(slips.get())) return act();
    // The code came meanwhile: it is on screen, and nobody has read it yet.
    if (slips.get().codes.length > 0) return null;
    setTimeout(() => setLeaving({ act }), 0);
    return null;
  };

  const leave = async (): SessionActionResult => {
    if (leaving === null) return null;
    if ('to' in leaving) {
      slips.clear();
      setLeaving(null);
      // In place of the held entry, so Back never returns to it.
      outer.replace(leaving.to);
      return null;
    }
    confirmed.current = true;
    // Only a failure comes back; the slips are still here then.
    const message = await leaving.act();
    confirmed.current = false;
    return message;
  };

  const stay = (): void => {
    setLeaving(null);
    // Back to the slips, also from the form of a next person.
    slips.choose(null);
    outer.push(ADD_PATH);
  };

  let sheet: ReactNode = null;
  const [code] = state.codes;
  if (code !== undefined) {
    sheet = (
      <LazySheet
        // The next code is a sheet of its own, so its title is announced.
        key={code.enrolmentCode}
        load={loadCodeSheet}
        sheetProps={{ code, onDone: slips.forgetCode }}
        onChunkFailure={() => false}
        // Nobody can read it any more, and it must not hold the app; the list offers a new one.
        onFailed={slips.forgetCode}
      />
    );
  } else if (leaving !== null) {
    sheet = (
      <LazySheet
        load={loadLeaveSheet}
        sheetProps={{ count: unprinted(state), onLeave: leave, onStay: stay }}
        onChunkFailure={() => false}
        onFailed={() => setLeaving(null)}
      />
    );
  }

  return {
    history,
    onSignOut: () => guard(onSignOut),
    onSwitchRole: (role: Role) => guard(() => onSwitchRole(role)),
    onChunkFailure: () => (atRisk(slips.get()) ? false : onChunkFailure()),
    sheet,
  };
}
