// The authentication endpoints (T0.5a). Handlers stay thin: they validate, call the service and set
// the cookie. Every response that carries a cookie is a session or a second-factor step being
// installed or cleared.
import { ROLES } from '@dar-alwaqar/shared';
import type { z } from '@hono/zod-openapi';
import { clearedSessionCookie, requirePrincipal, sessionCookie } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { clearedPendingCookie, pendingCookie } from '../../platform/http/pending.ts';
import { AppError } from '../../platform/http/problem.ts';
import type { ApiApp, ApiModule } from '../../platform/http/types.ts';
import {
  AdminListSchema,
  BUSY_RETRY_AFTER_SECONDS,
  ChangePasswordRequestSchema,
  CurrentUserSchema,
  LoginRequestSchema,
  PendingLoginSchema,
  REAUTH_WINDOW_MS,
  ReauthRequestSchema,
  SwitchRoleRequestSchema,
} from './model.ts';
import { listActiveAdmins } from './service/admins.ts';
import {
  type AccountsContext,
  type AccountsOptions,
  createAccountsContext,
} from './service/context.ts';
import { login, reauthenticate } from './service/login.ts';
import { changePassword } from './service/password.ts';
import { currentUser, type IssuedSession, logout, switchRole } from './service/sessions.ts';

const signedIn = {
  200: {
    description: 'The signed-in user. A new session cookie is set.',
    content: { 'application/json': { schema: CurrentUserSchema } },
  },
} as const;

const body = <T extends z.ZodType>(schema: T) =>
  ({ required: true, content: { 'application/json': { schema } } }) as const;

export const loginRoute = defineRoute({
  method: 'post',
  path: '/api/auth/login',
  access: 'public',
  summary: 'Sign in with a login code and password',
  request: { body: body(LoginRequestSchema) },
  responses: {
    ...signedIn,
    202: {
      description:
        'The account holds the admin role: a second-factor step was opened and its cookie set. No session yet.',
      content: { 'application/json': { schema: PendingLoginSchema } },
    },
  },
});

export const logoutRoute = defineRoute({
  method: 'post',
  path: '/api/auth/logout',
  access: 'public',
  summary:
    'End the current session and second-factor step (idempotent; always clears both cookies)',
  responses: { 204: { description: 'Signed out' } },
});

export const meRoute = defineRoute({
  method: 'get',
  path: '/api/auth/me',
  access: {
    roles: ROLES,
    ownership: { none: "reads only the caller's own account, taken from the session" },
    duringPasswordChange: true,
  },
  summary: 'The signed-in user',
  responses: {
    200: {
      description: 'The signed-in user',
      content: { 'application/json': { schema: CurrentUserSchema } },
    },
  },
});

export const passwordRoute = defineRoute({
  method: 'post',
  path: '/api/auth/password',
  access: {
    roles: ROLES,
    ownership: { none: "changes only the caller's own password, taken from the session" },
    duringPasswordChange: true,
    reauthWithinMs: REAUTH_WINDOW_MS,
  },
  summary: 'Change the password (needs a recent re-authentication)',
  request: { body: body(ChangePasswordRequestSchema) },
  responses: signedIn,
});

export const roleRoute = defineRoute({
  method: 'post',
  path: '/api/auth/role',
  access: {
    roles: ROLES,
    ownership: { none: "switches only the caller's own session, to a role the account holds" },
  },
  summary: 'Switch the active role, rotating the session',
  request: { body: body(SwitchRoleRequestSchema) },
  responses: signedIn,
});

export const reauthRoute = defineRoute({
  method: 'post',
  path: '/api/auth/reauth',
  access: {
    roles: ROLES,
    ownership: { none: "proves only the caller's own password, taken from the session" },
    duringPasswordChange: true,
  },
  summary: 'Prove the password again before a sensitive action',
  request: { body: body(ReauthRequestSchema) },
  responses: signedIn,
});

export const adminsRoute = defineRoute({
  method: 'get',
  path: '/api/admin/admins',
  access: {
    roles: ['admin'],
    ownership: {
      none: "the centre's admins (ID and name only) are listed to every admin; no person in the request",
    },
  },
  summary: 'The active admins, by name (ID and name only)',
  responses: {
    200: {
      description: 'The active admins; `self` marks the caller',
      content: { 'application/json': { schema: AdminListSchema } },
    },
  },
});

/** The client address Cloudflare sets; null when absent (local development only). */
const clientIp = (c: RouteContext): string | null => c.req.header('cf-connecting-ip') ?? null;

type RouteContext = Parameters<Parameters<ApiApp['openapi']>[1]>[0];

/**
 * A 401 `unauthenticated` from a session-changing call means the session is gone: clear the cookie
 * with it. A wrong password (`invalid_credentials`) leaves the session valid, so the cookie stays.
 */
async function clearingWhenUnauthenticated<T>(c: RouteContext, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof AppError && error.code === 'unauthenticated') {
      c.header('Set-Cookie', clearedSessionCookie());
    }
    throw error;
  }
}

export function registerAccountsRoutes(app: ApiApp, context: AccountsContext): void {
  const install = (c: RouteContext, session: IssuedSession) => {
    c.header('Set-Cookie', sessionCookie(session.token, session.maxAgeSeconds));
    return session.user;
  };

  app.openapi(loginRoute, async (c) => {
    const { code, password } = c.req.valid('json');
    const outcome = await login(context, c.var.scope, {
      code,
      password,
      ip: clientIp(c),
      presentedToken: c.var.auth.token,
      presentedPendingToken: c.var.pending.token,
    });
    if (outcome.kind === 'session') {
      const user = install(c, outcome.session);
      // The login ended any presented step (another account's, left in this browser): clear its cookie.
      if (c.var.pending.hadCookie) c.header('Set-Cookie', clearedPendingCookie(), { append: true });
      return c.json(user, 200);
    }
    // An admin's correct password, or anyone's whose account changed meanwhile (D-114): the login
    // ended any presented session and step, so their cookies are cleared whatever follows. Nothing
    // here may be cached.
    c.header('Cache-Control', 'no-store');
    if (outcome.kind !== 'pending') {
      if (c.var.auth.hadCookie) c.header('Set-Cookie', clearedSessionCookie(), { append: true });
      if (c.var.pending.hadCookie) {
        c.header('Set-Cookie', clearedPendingCookie(), { append: true });
      }
      if (outcome.kind === 'refused') throw new AppError(403, 'mfa_grant_required');
      if (outcome.kind === 'expired') throw new AppError(403, 'temporary_password_expired');
      throw new AppError(503, 'service_busy', { retryAfterSeconds: BUSY_RETRY_AFTER_SECONDS });
    }
    const { pending } = outcome;
    c.header('Set-Cookie', pendingCookie(pending.token, pending.maxAgeSeconds), { append: true });
    if (c.var.auth.hadCookie) c.header('Set-Cookie', clearedSessionCookie(), { append: true });
    return c.json({ stage: pending.stage, factors: [...pending.factors] }, 202);
  });

  app.openapi(logoutRoute, async (c) => {
    await logout(context, c.var.scope, c.var.auth.token, c.var.pending.token);
    c.header('Set-Cookie', clearedSessionCookie(), { append: true });
    if (c.var.pending.hadCookie) c.header('Set-Cookie', clearedPendingCookie(), { append: true });
    return c.body(null, 204);
  });

  app.openapi(meRoute, async (c) => c.json(await currentUser(context, requirePrincipal(c)), 200));

  app.openapi(passwordRoute, async (c) => {
    const { newPassword } = c.req.valid('json');
    const session = await clearingWhenUnauthenticated(c, () =>
      changePassword(context, c.var.scope, requirePrincipal(c), newPassword, clientIp(c)),
    );
    return c.json(install(c, session), 200);
  });

  app.openapi(roleRoute, async (c) => {
    const { role } = c.req.valid('json');
    const session = await clearingWhenUnauthenticated(c, () =>
      switchRole(context, c.var.scope, requirePrincipal(c), role),
    );
    return c.json(install(c, session), 200);
  });

  app.openapi(reauthRoute, async (c) => {
    const { password } = c.req.valid('json');
    const session = await clearingWhenUnauthenticated(c, () =>
      reauthenticate(context, c.var.scope, requirePrincipal(c), password, clientIp(c)),
    );
    return c.json(install(c, session), 200);
  });

  app.openapi(adminsRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await listActiveAdmins(context, requirePrincipal(c).personId), 200);
  });
}

/**
 * The accounts module. The composition root builds it with the second-factor port; tests build one
 * with other limits.
 */
export function createAccountsModule(options: AccountsOptions): ApiModule {
  return {
    name: 'accounts',
    register: (app, deps) => registerAccountsRoutes(app, createAccountsContext(deps, options)),
  };
}
