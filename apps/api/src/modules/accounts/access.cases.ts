// The access cases of every accounts route (D-086). The runner (testing/access-matrix.workerd.ts)
// adds the denials it can derive from each route's declaration; these are the cases only the module
// can state: what an allowed caller sends and what comes back. An admin session is refused (401) by
// the runner until T0.5b adds MFA, so T0.5b updates the expectations for the admin role.
import { ROLES } from '@dar-alwaqar/shared';
import type { AccessCase, RouteAccessCases } from '../../testing/access-matrix.ts';

const forEveryRole = (
  status: number,
  request?: { readonly body?: unknown },
): readonly AccessCase[] =>
  ROLES.map((role) => ({ kind: 'allowed', role, status, ...(request ? { request } : {}) }));

export const accountsAccessCases: readonly RouteAccessCases[] = [
  {
    route: 'POST /api/auth/login',
    cases: [
      {
        kind: 'public',
        request: { body: { code: '00000000', password: 'a password nobody has' } },
        // The handler answers: an unknown code is an ordinary 401 invalid_credentials, never the
        // session guard's `unauthenticated`.
        status: 401,
      },
    ],
  },
  { route: 'POST /api/auth/logout', cases: [{ kind: 'public', status: 204 }] },
  { route: 'GET /api/auth/me', cases: forEveryRole(200) },
  {
    route: 'POST /api/auth/password',
    cases: forEveryRole(200, { body: { newPassword: 'another calm morning sky' } }),
  },
  {
    route: 'POST /api/auth/reauth',
    cases: forEveryRole(200, { body: { password: '{password}' } }),
  },
  { route: 'POST /api/auth/role', cases: forEveryRole(200, { body: { role: '{role}' } }) },
];
