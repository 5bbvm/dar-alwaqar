// The app's ties to the browser (T0.7 plan S7, S8, S9, R9), behind one small interface so the gate
// is tested without a real window: full reloads, the cross-tab session channel, the role hint.
import type { Role } from '@dar-alwaqar/shared';

/** The one localStorage key the session code writes (R9). Never personal data. */
export const LAST_ROLE_KEY = 'dar.lastRole';
export const SESSION_CHANNEL = 'dar-session';
/** history.state marker of the one reload after a chunk failed to load (S7). */
const RELOAD_MARKER = 'darReloaded';

/** Roles whose layout may be fetched early from the hint. Never admin (S9). */
const PRELOADABLE: ReadonlySet<string> = new Set<Role>(['student', 'parent', 'teacher']);

export interface BrowserEnv {
  /** Leaves the current document for `path`, so nothing of the previous page stays in memory. */
  readonly replace: (path: string) => void;
  readonly reload: () => void;
  /** False when the browser knows it is offline (a reload would land on its offline page). */
  readonly online: () => boolean;
  /** Tells the other tabs that the session changed; they reload (S8). */
  readonly broadcast: () => void;
  readonly rememberRole: (role: Role) => void;
  readonly forgetRole: () => void;
  /** The last non-admin role used on this device, to start loading its layout early. */
  readonly lastRole: () => Role | undefined;
  /**
   * After a chunk failed to load (Vite rethrows a failed preload into the import, so the layout's
   * error boundary sees every case): reloads once and returns true, or returns false when this page
   * is already that reload (the caller then shows the error screen).
   */
  readonly reloadOnce: () => boolean;
  /** Called once a layout loaded: a later failure may reload again. */
  readonly clearReloadMarker: () => void;
}

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** Storage can be missing or throw (private modes, disabled storage); the hint is optional. */
function storageOf(win: Window): StorageLike | undefined {
  try {
    return win.localStorage;
  } catch {
    return undefined;
  }
}

function attempt(action: () => void): void {
  try {
    action();
  } catch {
    // The hint is an optimisation only; failing to store it changes nothing else.
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

/** The browser window, with its constructors (BroadcastChannel). */
export type BrowserWindow = Window & typeof globalThis;

export function createBrowserEnv(win: BrowserWindow): BrowserEnv {
  const storage = storageOf(win);
  const channel =
    typeof win.BroadcastChannel === 'function' ? new win.BroadcastChannel(SESSION_CHANNEL) : null;
  if (channel !== null) channel.onmessage = () => win.location.reload();
  // A page restored from the back/forward cache re-checks the session (S8).
  win.addEventListener('pageshow', (event) => {
    if (event.persisted) win.location.reload();
  });
  const env: BrowserEnv = {
    replace: (path) => win.location.replace(path),
    reload: () => win.location.reload(),
    online: () => win.navigator.onLine !== false,
    broadcast: () => channel?.postMessage('changed'),
    rememberRole: (role) => {
      if (role === 'admin') env.forgetRole();
      else attempt(() => storage?.setItem(LAST_ROLE_KEY, role));
    },
    forgetRole: () => attempt(() => storage?.removeItem(LAST_ROLE_KEY)),
    lastRole: () => {
      let value: string | null | undefined;
      attempt(() => {
        value = storage?.getItem(LAST_ROLE_KEY);
      });
      return typeof value === 'string' && PRELOADABLE.has(value) ? (value as Role) : undefined;
    },
    reloadOnce: () => {
      const state: unknown = win.history.state;
      if (isRecord(state) && state[RELOAD_MARKER] === true) return false;
      win.history.replaceState({ ...(isRecord(state) ? state : {}), [RELOAD_MARKER]: true }, '');
      win.location.reload();
      return true;
    },
    clearReloadMarker: () => {
      const state: unknown = win.history.state;
      if (!isRecord(state) || !(RELOAD_MARKER in state)) return;
      const { [RELOAD_MARKER]: _marker, ...rest } = state;
      win.history.replaceState(rest, '');
    },
  };
  return env;
}
