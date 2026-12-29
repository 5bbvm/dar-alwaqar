// The access cases of every accounts route (D-086). The runner (testing/access-matrix.workerd.ts)
// adds the denials it can derive from each route's declaration; these are the cases only the module
// can state: what an allowed caller sends and what comes back. Admin sessions are seeded with the
// second factor complete (T0.5b); the runner adds the refusal of one without it.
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
  // T0.7b: admins only; the list holds no person from the request, so there is no other-user case.
  { route: 'GET /api/admin/admins', cases: [{ kind: 'allowed', role: 'admin', status: 200 }] },
  // T1.3c: admins only, and never on themselves. The peer here was not added through the app, and holds only
  // the admin role, so two of the calls reach the service and are refused there with their own answer.
  {
    route: 'GET /api/admin/admins/members',
    cases: [{ kind: 'allowed', role: 'admin', status: 200 }],
  },
  {
    route: 'POST /api/admin/admins',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: { body: { personId: '{fresh}', fullName: 'Synthetic Admin', gender: 'male' } },
        status: 201,
      },
    ],
  },
  {
    route: 'POST /api/admin/admins/{personId}/promote',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: { path: '/api/admin/admins/{other}/promote' },
        status: 200,
      },
      {
        kind: 'foreign',
        role: 'admin',
        request: { path: '/api/admin/admins/{erased}/promote' },
      },
    ],
  },
  ...(
    [
      ['POST', '/reissue', 409],
      ['POST', '/disable', 204],
      ['POST', '/enable', 204],
      ['DELETE', '', 409],
    ] as const
  ).map(
    ([method, action, status]): RouteAccessCases => ({
      route: `${method} /api/admin/admins/{personId}${action}`,
      cases: [
        {
          kind: 'own',
          role: 'admin',
          request: { path: `/api/admin/admins/{peer}${action}` },
          status,
        },
        {
          kind: 'foreign',
          role: 'admin',
          request: { path: `/api/admin/admins/{other}${action}` },
        },
      ],
    }),
  ),
  // T1.3a: admins only. Another admin's password and status are out of reach (the foreign cases of the
  // first three); anyone's roles and name are not, so there the stranger is someone already erased.
  {
    route: 'POST /api/admin/accounts',
    cases: [
      {
        kind: 'allowed',
        role: 'admin',
        request: {
          body: {
            personId: '{fresh}',
            fullName: 'Synthetic Parent',
            gender: 'male',
            roles: ['parent'],
          },
        },
        status: 201,
      },
    ],
  },
  ...(['reset-password', 'disable', 'enable'] as const).map(
    (action): RouteAccessCases => ({
      route: `POST /api/admin/accounts/{personId}/${action}`,
      cases: [
        {
          kind: 'own',
          role: 'admin',
          request: { path: `/api/admin/accounts/{other}/${action}` },
          status: action === 'reset-password' ? 200 : 204,
        },
        {
          kind: 'foreign',
          role: 'admin',
          request: { path: `/api/admin/accounts/{peer}/${action}` },
        },
      ],
    }),
  ),
  ...(['PUT', 'DELETE'] as const).map(
    (method): RouteAccessCases => ({
      route: `${method} /api/admin/accounts/{personId}/roles/{role}`,
      cases: [
        {
          kind: 'own',
          role: 'admin',
          request: { path: '/api/admin/accounts/{other}/roles/teacher' },
          status: 204,
        },
        {
          kind: 'foreign',
          role: 'admin',
          request: { path: '/api/admin/accounts/{erased}/roles/teacher' },
        },
      ],
    }),
  ),
  {
    route: 'PUT /api/admin/people/{personId}',
    cases: [
      {
        kind: 'own',
        role: 'admin',
        request: {
          path: '/api/admin/people/{other}',
          body: { fullName: 'Synthetic Renamed', gender: 'female', version: 1 },
        },
        status: 200,
      },
      {
        kind: 'foreign',
        role: 'admin',
        request: {
          path: '/api/admin/people/{erased}',
          body: { fullName: 'Synthetic Renamed', gender: 'female', version: 1 },
        },
      },
    ],
  },
];
