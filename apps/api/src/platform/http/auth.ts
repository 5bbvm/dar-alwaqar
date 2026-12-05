// Session cookies, the lazy session lookup and the access guards (D-005, D-080). The cookie is
// `__Host-` prefixed (Secure, Path=/, no Domain), HttpOnly and SameSite=Lax. Resolution reads the
// database at most once per request and only when a route asks for it, so public routes such as
// health never touch D1.
import type { Role } from '@dar-alwaqar/shared';
import type { MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';
import type { AuthState, Principal, SessionResolver } from './principal.ts';
import { AppError } from './problem.ts';
import type { AppEnv } from './types.ts';

export const SESSION_COOKIE = '__Host-session';
/** A token is 32 random bytes as 43 base64url characters; anything else is refused before any read. */
const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

const ATTRIBUTES = 'Path=/; Secure; HttpOnly; SameSite=Lax';

/** The `Set-Cookie` value that installs a session. `maxAgeSeconds` is the remaining absolute life. */
export function sessionCookie(token: string, maxAgeSeconds: number): string {
  return `${SESSION_COOKIE}=${token}; ${ATTRIBUTES}; Max-Age=${Math.max(0, Math.floor(maxAgeSeconds))}`;
}

/** The `Set-Cookie` value that removes the session cookie (same attributes, so it matches). */
export function clearedSessionCookie(): string {
  return `${SESSION_COOKIE}=; ${ATTRIBUTES}; Max-Age=0`;
}

/** Whether `value` has the shape of a session token. */
export const isSessionToken = (value: string): boolean => TOKEN_FORMAT.test(value);

/** Reads the session cookie and offers lazy, memoised resolution through the port. */
export function sessionContext(resolver: SessionResolver): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const raw = getCookie(c, SESSION_COOKIE);
    const token = raw !== undefined && isSessionToken(raw) ? raw : null;
    let pending: Promise<Principal | null> | undefined;
    const auth: AuthState = {
      token,
      hadCookie: raw !== undefined,
      principal() {
        if (token === null) return Promise.resolve(null);
        pending ??= resolver.resolve(token, Date.now());
        return pending;
      },
    };
    c.set('auth', auth);
    await next();
  };
}

export interface GuardOptions {
  /** The roles allowed: the session's active role must be one of them (D-086). */
  readonly roles: readonly Role[];
  /** Let a caller who must still change their password through (logout, me, the change itself). */
  readonly duringPasswordChange: boolean;
  /** Require the password to have been proven within this many milliseconds. */
  readonly reauthWithinMs?: number | undefined;
}

/**
 * Guard for `authenticated` routes. The order is fixed: 401 without a session, 403 while a password
 * change is owed, 403 for a role the route does not allow, 403 for a stale re-authentication. The
 * role comes from the session lookup, so the check costs no extra read.
 */
export function accessGuard(options: GuardOptions): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    const principal = await c.var.auth.principal();
    if (principal === null) {
      if (c.var.auth.hadCookie) c.header('Set-Cookie', clearedSessionCookie());
      throw new AppError(401, 'unauthenticated');
    }
    if (principal.mustChangePassword && !options.duringPasswordChange) {
      throw new AppError(403, 'password_change_required');
    }
    if (!options.roles.includes(principal.activeRole)) throw new AppError(403, 'forbidden');
    if (options.reauthWithinMs !== undefined)
      requireRecentReauth(principal, options.reauthWithinMs);
    c.set('principal', principal);
    await next();
  };
}

/** Throws `reauth_required` unless the password was proven within `withinMs` (D-040). */
export function requireRecentReauth(
  principal: Principal,
  withinMs: number,
  now = Date.now(),
): void {
  if (principal.reauthAt === null || now - principal.reauthAt > withinMs) {
    throw new AppError(403, 'reauth_required');
  }
}

/** The principal an access guard set; reaching a handler without one is a wiring bug. */
export function requirePrincipal(c: {
  readonly var: { readonly principal: Principal | undefined };
}): Principal {
  const principal = c.var.principal;
  if (principal === undefined) throw new Error('No principal: the route is not guarded.');
  return principal;
}
