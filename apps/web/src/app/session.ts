// The session as the app sees it (T0.7 plan P2.2): one small store, fed by the first GET /me, by
// the login and password screens, and by the API wrapper's session signals.
import type { CurrentUser, PendingStep, SessionSignal } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';

export type Session =
  /** The first /me has not answered yet. */
  | { readonly status: 'loading' }
  /** The first /me failed for a reason other than 401: offline, or a server error. */
  | {
      readonly status: 'failed';
      readonly requestId: string | undefined;
      readonly offline: boolean;
      /** The service is closed (D-107): the screen says so, and needs no reference. */
      readonly closed: boolean;
    }
  /** Signed out. `notice` is set only when a session that was in use ended (design S24). */
  | { readonly status: 'signedOut'; readonly notice: string | undefined }
  /**
   * An admin's password was right and a second-factor step is open (T0.7b): no session yet. The
   * step's screens hold everything else, the recovery codes included, until a session exists.
   */
  | { readonly status: 'step'; readonly step: PendingStep }
  | { readonly status: 'signedIn'; readonly user: CurrentUser }
  /** Signed out or switching role: the page is being replaced, and shows nothing personal. */
  | { readonly status: 'leaving' };

type Listener = () => void;

export interface SessionStore {
  readonly get: () => Session;
  readonly subscribe: (listener: Listener) => () => void;
  readonly set: (session: Session) => void;
  /** The API wrapper's signal handler: a 401 or a 403 password_change_required anywhere. */
  readonly signal: (signal: SessionSignal) => void;
  /**
   * Marks a sign-out in progress. While set, signals are ignored: the sign-out's own 401 must not
   * route in-app with the session-ended notice while the page is being replaced.
   */
  readonly setLeaving: (leaving: boolean) => void;
}

export function createSessionStore(initial: Session = { status: 'loading' }): SessionStore {
  let session = initial;
  let leaving = false;
  const listeners = new Set<Listener>();
  const set = (next: Session): void => {
    session = next;
    for (const listener of listeners) listener();
  };
  return {
    get: () => session,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    set,
    signal: (signal) => {
      if (leaving) return;
      if (signal === 'unauthenticated') {
        const wasSignedIn = session.status === 'signedIn';
        set({ status: 'signedOut', notice: wasSignedIn ? strings.errors.sessionEnded : undefined });
      } else if (session.status === 'signedIn' && !session.user.mustChangePassword) {
        set({ status: 'signedIn', user: { ...session.user, mustChangePassword: true } });
      }
    },
    setLeaving: (value) => {
      leaving = value;
    },
  };
}

export const LOGIN_PATH = '/login';
export const PASSWORD_PATH = '/password';
export const HOME_PATH = '/';

/** Where the session must be: the path to replace the current one with, or null to stay. */
export function requiredPath(session: Session, path: string): string | null {
  switch (session.status) {
    case 'loading':
    case 'failed':
    case 'leaving':
      return null;
    case 'signedOut':
    case 'step':
      return path === LOGIN_PATH ? null : LOGIN_PATH;
    case 'signedIn':
      if (session.user.mustChangePassword) return path === PASSWORD_PATH ? null : PASSWORD_PATH;
      return path === LOGIN_PATH || path === PASSWORD_PATH ? HOME_PATH : null;
  }
}
