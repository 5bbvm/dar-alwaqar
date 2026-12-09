// The authenticated caller and the port through which platform middleware resolves a session
// (D-080). Platform declares the interface; a module implements it; `app.ts` wires them, so the
// platform never imports a module.
import type { Role } from '@dar-alwaqar/shared';

export interface Principal {
  readonly personId: string;
  readonly activeRole: Role;
  /** Every role the account holds right now (checked on every request). */
  readonly roles: readonly Role[];
  readonly mustChangePassword: boolean;
  /** SHA-256 of the session token: the session's identity at rest. Never the token itself. */
  readonly sessionKey: string;
  readonly absoluteExpiresAt: number;
  /** When the password was last proven in this session, for `requireRecentReauth`. */
  readonly reauthAt: number | null;
  /** When the second factor was completed (T0.5b); null for a session that never needed it. */
  readonly mfaAt: number | null;
}

/** Resolves a session token to its principal, or null when the session is not valid. */
export interface SessionResolver {
  resolve(token: string, now: number): Promise<Principal | null>;
}

/** What `sessionContext` records about the request's cookie. Resolution is lazy: one read, on demand. */
export interface AuthState {
  /** The session token, when the cookie has the right shape; null otherwise. */
  readonly token: string | null;
  /** Whether a session cookie was sent at all (a stale one is cleared on a 401). */
  readonly hadCookie: boolean;
  principal(): Promise<Principal | null>;
}
