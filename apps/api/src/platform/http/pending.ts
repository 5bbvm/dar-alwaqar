// The second-factor step between a correct password and a session (T0.5b, design §3.3). It is not a
// session: it lives in its own table behind its own cookie, `__Host-mfa` (Secure, Path=/, no Domain,
// HttpOnly, SameSite=Strict: it is only ever sent by same-site POSTs), and the session resolver never
// reads it. A route opts in with `access: { pending: 'verify' | 'enroll' }`; the lookup is lazy and
// memoised, so a route that does not ask never touches the database. Platform declares the port; a
// module implements it; `app.ts` wires them.
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import { isSessionToken } from './auth.ts';
import { AppError } from './problem.ts';
import type { AppEnv } from './types.ts';

export const PENDING_COOKIE = '__Host-mfa';

const ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Strict';

export const PENDING_PURPOSES = ['verify', 'enroll'] as const;
export type PendingPurpose = (typeof PENDING_PURPOSES)[number];

/** The `Set-Cookie` value that installs a pending step. `maxAgeSeconds` is its remaining life. */
export function pendingCookie(token: string, maxAgeSeconds: number): string {
  return `${PENDING_COOKIE}=${token}; ${ATTRIBUTES}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

/** The `Set-Cookie` value that removes the pending cookie (same attributes, so it matches). */
export function clearedPendingCookie(): string {
  return `${PENDING_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

/** A live pending step: who proved their password, and which step they may take. Never a role. */
export interface PendingPrincipal {
  readonly personId: string;
  readonly purpose: PendingPurpose;
  /** SHA-256 of the pending token: the step's identity at rest. Never the token itself. */
  readonly pendingKey: string;
  readonly expiresAt: number;
}

/** Resolves a pending token to its step, or null when it is unknown, expired or its account is not active. */
export interface PendingResolver {
  resolve(token: string, now: number): Promise<PendingPrincipal | null>;
}

/** What `pendingContext` records about the request's `__Host-mfa` cookie. */
export interface PendingState {
  /** The token, when the cookie has the right shape; null otherwise. */
  readonly token: string | null;
  /** Whether a pending cookie was sent at all (a stale one is cleared on a refusal). */
  readonly hadCookie: boolean;
  principal(): Promise<PendingPrincipal | null>;
}

/** Reads the pending cookie and offers lazy, memoised resolution through the port. */
export function pendingContext(resolver: PendingResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const raw = getCookie(c, PENDING_COOKIE);
    const token = raw !== undefined && isSessionToken(raw) ? raw : null;
    let resolved: Promise<PendingPrincipal | null> | undefined;
    c.set('pending', {
      token,
      hadCookie: raw !== undefined,
      principal() {
        if (token === null) return Promise.resolve(null);
        resolved ??= resolver.resolve(token, Date.now());
        return resolved;
      },
    });
    await next();
  };
}

/**
 * Guard for `pending` routes: 401 without a live pending step, 403 for a step of the other purpose.
 * Either refusal clears the cookie, so a browser never keeps retrying a dead step.
 */
export function pendingGuard(purpose: PendingPurpose): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const pending = await c.var.pending.principal();
    if (pending === null) {
      if (c.var.pending.hadCookie) c.header('Set-Cookie', clearedPendingCookie());
      throw new AppError(401, 'unauthenticated');
    }
    if (pending.purpose !== purpose) {
      c.header('Set-Cookie', clearedPendingCookie());
      throw new AppError(403, 'forbidden');
    }
    c.set('pendingPrincipal', pending);
    await next();
  };
}

/** The pending step a pending guard set; reaching a handler without one is a wiring bug. */
export function requirePending(c: {
  readonly var: { readonly pendingPrincipal: PendingPrincipal | undefined };
}): PendingPrincipal {
  const pending = c.var.pendingPrincipal;
  if (pending === undefined) throw new Error('No pending step: the route is not guarded.');
  return pending;
}
