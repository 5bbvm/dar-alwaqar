// The authentication endpoints (T0.5a). Handlers stay thin: they validate, call the service and set
// the cookie. Every response that carries a cookie is a session or a second-factor step being
// installed or cleared.
import { ROLES } from '@dar-alwaqar/shared';
import type { z } from '@hono/zod-openapi';
import { clearedSessionCookie, requirePrincipal, sessionCookie } from '../../platform/http/auth.ts';
import { defineRoute } from '../../platform/http/define-route.ts';
import { ownershipPolicy } from '../../platform/http/ownership.ts';
import { clearedPendingCookie, pendingCookie } from '../../platform/http/pending.ts';
import { AppError } from '../../platform/http/problem.ts';
import type { ApiApp, ApiModule } from '../../platform/http/types.ts';
import {
  AccountParamsSchema,
  AccountRoleParamsSchema,
  AccountSlipSchema,
  AddAdminRequestSchema,
  AdminListSchema,
  AdminMembersSchema,
  AdminSetupCodeSchema,
  AdminSlipSchema,
  BUSY_RETRY_AFTER_SECONDS,
  ChangePasswordRequestSchema,
  CreateAccountRequestSchema,
  CurrentUserSchema,
  LoginRequestSchema,
  PendingLoginSchema,
  PersonDetailsSchema,
  REAUTH_WINDOW_MS,
  ReauthRequestSchema,
  SwitchRoleRequestSchema,
  UpdatePersonRequestSchema,
} from './model.ts';
import {
  addAdmin,
  listAdminMembers,
  promoteToAdmin,
  reissueAdmin,
  removeAdmin,
  setAdminStatus,
} from './service/admin-members.ts';
import { listActiveAdmins } from './service/admins.ts';
import {
  type AccountsContext,
  type AccountsOptions,
  createAccountsContext,
} from './service/context.ts';
import { login, reauthenticate } from './service/login.ts';
import {
  createAccount,
  resetPassword,
  setAccountRole,
  setAccountStatus,
  updatePerson,
} from './service/manage.ts';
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

// ---- Managing people and accounts (T1.3a) ----

/** Anyone's account but an admin's: refused with the same 404 as nobody's, inside the service. */
const memberAccess = {
  roles: ['admin'],
  ownership: ownershipPolicy('accounts.member'),
  reauthWithinMs: REAUTH_WINDOW_MS,
} as const;
const slip = (description: string) =>
  ({ description, content: { 'application/json': { schema: AccountSlipSchema } } }) as const;

export const createAccountRoute = defineRoute({
  method: 'post',
  path: '/api/admin/accounts',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new person; an ID that was ever used is refused' },
  },
  summary: 'Create a teacher or a parent, with an account and a temporary password',
  request: { body: body(CreateAccountRequestSchema) },
  responses: { 201: slip('Created. The temporary password is shown once, for the printed slip.') },
});

export const resetPasswordRoute = defineRoute({
  method: 'post',
  path: '/api/admin/accounts/{personId}/reset-password',
  access: memberAccess,
  summary: "Replace an account's password with a temporary one and end its sessions",
  request: { params: AccountParamsSchema },
  responses: { 200: slip('Reset. The temporary password is shown once, for the printed slip.') },
});

export const disableAccountRoute = defineRoute({
  method: 'post',
  path: '/api/admin/accounts/{personId}/disable',
  access: memberAccess,
  summary: 'Disable an account and end its sessions',
  request: { params: AccountParamsSchema },
  responses: { 204: { description: 'Disabled, now or already' } },
});

export const enableAccountRoute = defineRoute({
  method: 'post',
  path: '/api/admin/accounts/{personId}/enable',
  access: memberAccess,
  summary: 'Enable a disabled account',
  request: { params: AccountParamsSchema },
  responses: { 204: { description: 'Enabled, now or already' } },
});

/** Any account: an admin may also teach or be a parent, and every admin is told. */
const roleAccess = { ...memberAccess, ownership: ownershipPolicy('accounts.any') } as const;

export const grantRoleRoute = defineRoute({
  method: 'put',
  path: '/api/admin/accounts/{personId}/roles/{role}',
  access: roleAccess,
  summary: 'Give an account the teacher or the parent role and end its sessions',
  request: { params: AccountRoleParamsSchema },
  responses: { 204: { description: 'Given, now or already' } },
});

export const revokeRoleRoute = defineRoute({
  method: 'delete',
  path: '/api/admin/accounts/{personId}/roles/{role}',
  access: roleAccess,
  summary: 'Take the teacher or the parent role from an account and end its sessions',
  request: { params: AccountRoleParamsSchema },
  responses: { 204: { description: 'Taken, now or already' } },
});

export const updatePersonRoute = defineRoute({
  method: 'put',
  path: '/api/admin/people/{personId}',
  access: { roles: ['admin'], ownership: ownershipPolicy('people.active') },
  summary: "Correct a person's name or gender, from the version last read",
  request: { params: AccountParamsSchema, body: body(UpdatePersonRequestSchema) },
  responses: {
    200: {
      description: 'The person as saved',
      content: { 'application/json': { schema: PersonDetailsSchema } },
    },
  },
});

// ---- The admins themselves (T1.3c, D-127) ----

/** Another admin: anyone else, the caller included, is refused with the same 404 inside the service. */
const peerAccess = { ...memberAccess, ownership: ownershipPolicy('accounts.peer-admin') } as const;

export const adminMembersRoute = defineRoute({
  method: 'get',
  path: '/api/admin/admins/members',
  access: {
    roles: ['admin'],
    ownership: { none: "the centre's admins are shown to every admin; no person in the request" },
  },
  summary: 'Every admin, with their status and whether their second factor is set up',
  responses: {
    200: {
      description: 'The admins, disabled ones too; `self` marks the caller',
      content: { 'application/json': { schema: AdminMembersSchema } },
    },
  },
});

export const addAdminRoute = defineRoute({
  method: 'post',
  path: '/api/admin/admins',
  access: {
    roles: ['admin'],
    ownership: { none: 'creates a new person; an ID that was ever used is refused' },
    reauthWithinMs: REAUTH_WINDOW_MS,
  },
  summary: 'Create a new admin, with a temporary password and an enrolment code',
  request: { body: body(AddAdminRequestSchema) },
  responses: {
    201: {
      description:
        'Created. The password and the code are shown once, for a face-to-face handover.',
      content: { 'application/json': { schema: AdminSlipSchema } },
    },
  },
});

export const promoteAdminRoute = defineRoute({
  method: 'post',
  path: '/api/admin/admins/{personId}/promote',
  access: roleAccess,
  summary: 'Give an existing account the admin role, end its sessions and issue an enrolment code',
  request: { params: AccountParamsSchema },
  responses: {
    200: {
      description: 'Given. The code is shown once; the password stays the same.',
      content: { 'application/json': { schema: AdminSetupCodeSchema } },
    },
  },
});

export const reissueAdminRoute = defineRoute({
  method: 'post',
  path: '/api/admin/admins/{personId}/reissue',
  access: peerAccess,
  summary: 'A new password and enrolment code for an admin who never finished enrolling',
  request: { params: AccountParamsSchema },
  responses: {
    200: {
      description: 'Issued. The password and the code are shown once.',
      content: { 'application/json': { schema: AdminSlipSchema } },
    },
  },
});

export const disableAdminRoute = defineRoute({
  method: 'post',
  path: '/api/admin/admins/{personId}/disable',
  access: peerAccess,
  summary: 'Disable another admin and end their sessions',
  request: { params: AccountParamsSchema },
  responses: { 204: { description: 'Disabled, now or already' } },
});

export const enableAdminRoute = defineRoute({
  method: 'post',
  path: '/api/admin/admins/{personId}/enable',
  access: peerAccess,
  summary: 'Enable another admin',
  request: { params: AccountParamsSchema },
  responses: { 204: { description: 'Enabled, now or already' } },
});

export const removeAdminRoute = defineRoute({
  method: 'delete',
  path: '/api/admin/admins/{personId}',
  access: peerAccess,
  summary: 'Take the admin role from another admin, with their sessions and second factor',
  request: { params: AccountParamsSchema },
  responses: { 204: { description: 'Taken' } },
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

  app.openapi(createAccountRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const request = c.req.valid('json');
    return c.json(await createAccount(context, c.var.scope, requirePrincipal(c), request), 201);
  });

  app.openapi(resetPasswordRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const { personId } = c.req.valid('param');
    return c.json(await resetPassword(context, c.var.scope, requirePrincipal(c), personId), 200);
  });

  app.openapi(disableAccountRoute, async (c) => {
    const { personId } = c.req.valid('param');
    await setAccountStatus(context, c.var.scope, requirePrincipal(c), personId, 'disabled');
    return c.body(null, 204);
  });

  app.openapi(enableAccountRoute, async (c) => {
    const { personId } = c.req.valid('param');
    await setAccountStatus(context, c.var.scope, requirePrincipal(c), personId, 'active');
    return c.body(null, 204);
  });

  app.openapi(grantRoleRoute, async (c) => {
    await setAccountRole(context, c.var.scope, requirePrincipal(c), c.req.valid('param'), true);
    return c.body(null, 204);
  });

  app.openapi(revokeRoleRoute, async (c) => {
    await setAccountRole(context, c.var.scope, requirePrincipal(c), c.req.valid('param'), false);
    return c.body(null, 204);
  });

  app.openapi(adminMembersRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    return c.json(await listAdminMembers(context, requirePrincipal(c).personId), 200);
  });

  app.openapi(addAdminRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const request = c.req.valid('json');
    return c.json(await addAdmin(context, c.var.scope, requirePrincipal(c), request), 201);
  });

  app.openapi(promoteAdminRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const { personId } = c.req.valid('param');
    return c.json(await promoteToAdmin(context, c.var.scope, requirePrincipal(c), personId), 200);
  });

  app.openapi(reissueAdminRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const { personId } = c.req.valid('param');
    return c.json(await reissueAdmin(context, c.var.scope, requirePrincipal(c), personId), 200);
  });

  app.openapi(disableAdminRoute, async (c) => {
    const { personId } = c.req.valid('param');
    await setAdminStatus(context, c.var.scope, requirePrincipal(c), personId, 'disabled');
    return c.body(null, 204);
  });

  app.openapi(enableAdminRoute, async (c) => {
    const { personId } = c.req.valid('param');
    await setAdminStatus(context, c.var.scope, requirePrincipal(c), personId, 'active');
    return c.body(null, 204);
  });

  app.openapi(removeAdminRoute, async (c) => {
    const { personId } = c.req.valid('param');
    await removeAdmin(context, c.var.scope, requirePrincipal(c), personId);
    return c.body(null, 204);
  });

  app.openapi(updatePersonRoute, async (c) => {
    c.header('Cache-Control', 'no-store');
    const { personId } = c.req.valid('param');
    const update = c.req.valid('json');
    return c.json(
      await updatePerson(context, c.var.scope, requirePrincipal(c), personId, update),
      200,
    );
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
