// Every served route is in the contract, every contract route was declared through defineRoute, and
// the public ones are exactly the reviewed list (D-062). Deny-by-default cannot silently regress.
import { describe, expect, it } from 'vitest';
import { createApp } from './app.ts';
import { declaredRoutes, routeKey } from './platform/http/define-route.ts';
import { tableProblems } from './testing/access-matrix.ts';
import { PRODUCTION_ACCESS_CASES } from './testing/access-registry.ts';
import { NO_DB_DEPS } from './testing/deps.ts';

/** Routes anyone may call without signing in. Adding one is a reviewed change. */
const PUBLIC_ROUTES = [
  'GET /api/health',
  'POST /api/auth/login',
  'POST /api/auth/logout',
  // The web app's reports (D-109): capped, limited per address, no database.
  'POST /api/reports/error',
  'POST /api/reports/vitals',
];

/**
 * Routes that need a session, with their roles and ownership kind. Widening a role list or adding a
 * `none` is a reviewed change to this list (D-086).
 */
const ALL_ROLES = 'admin,teacher,parent,student';
const AUTHENTICATED_ROUTES: Readonly<Record<string, string>> = {
  'POST /api/admin/accounts': 'admin none',
  'POST /api/admin/accounts/{personId}/reset-password': 'admin policy',
  'POST /api/admin/accounts/{personId}/disable': 'admin policy',
  'POST /api/admin/accounts/{personId}/enable': 'admin policy',
  'PUT /api/admin/accounts/{personId}/roles/{role}': 'admin policy',
  'DELETE /api/admin/accounts/{personId}/roles/{role}': 'admin policy',
  'PUT /api/admin/people/{personId}': 'admin policy',
  'GET /api/admin/people/{personId}': 'admin policy',
  'GET /api/admin/home': 'admin none',
  'POST /api/admin/people/search': 'admin none',
  'POST /api/admin/people/same-name': 'admin none',
  'GET /api/admin/admins': 'admin none',
  'GET /api/admin/admins/members': 'admin none',
  'POST /api/admin/admins': 'admin none',
  'POST /api/admin/admins/{personId}/promote': 'admin policy',
  'POST /api/admin/admins/{personId}/reissue': 'admin policy',
  'POST /api/admin/admins/{personId}/disable': 'admin policy',
  'POST /api/admin/admins/{personId}/enable': 'admin policy',
  'DELETE /api/admin/admins/{personId}': 'admin policy',
  'GET /api/admin/backups/latest': 'admin none',
  'POST /api/admin/backups/download': 'admin none',
  'GET /api/admin/notices': 'admin none',
  'POST /api/admin/notices/seen': 'admin none',
  'POST /api/admin/mfa/reset': 'admin policy',
  'GET /api/admin/sections': 'admin none',
  'GET /api/admin/sections/{sectionId}': 'admin policy',
  'POST /api/admin/sections': 'admin none',
  'PUT /api/admin/sections/{sectionId}': 'admin policy',
  'POST /api/admin/sections/{sectionId}/archive': 'admin policy',
  'PUT /api/admin/sections/{sectionId}/schedule': 'admin policy',
  'PUT /api/admin/sections/{sectionId}/teachers/{teacherId}': 'admin policy',
  'DELETE /api/admin/sections/{sectionId}/teachers/{teacherId}': 'admin policy',
  'GET /api/admin/closures': 'admin none',
  'POST /api/admin/closures': 'admin none',
  'DELETE /api/admin/closures/{closureId}': 'admin policy',
  'GET /api/admin/sections/{sectionId}/class-sessions': 'admin policy',
  'POST /api/admin/class-sessions': 'admin policy',
  'POST /api/admin/class-sessions/cancel': 'admin policy',
  'POST /api/admin/class-sessions/restore': 'admin policy',
  'GET /api/teacher/class-sessions': 'teacher none',
  'GET /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}': 'teacher policy',
  'PUT /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance':
    'teacher policy',
  'PATCH /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}':
    'teacher policy',
  'POST /api/teacher/class-sessions/cancel': 'teacher policy',
  'GET /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}':
    'teacher policy',
  'PUT /api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}':
    'teacher policy',
  'GET /api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}':
    'admin policy',
  'PUT /api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}':
    'admin policy',
  'PUT /api/teacher/students/{studentId}/assignment': 'teacher policy',
  'GET /api/inbox': 'parent none',
  'GET /api/push/key': 'admin,teacher,parent,student none',
  'POST /api/push/subscriptions': 'admin,teacher,parent,student none',
  'DELETE /api/push/subscriptions': 'admin,teacher,parent,student none',
  'GET /api/parent/children': 'parent none',
  'GET /api/parent/children/{studentId}/history': 'parent policy',
  'POST /api/inbox/seen': 'parent none',
  'GET /api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}': 'admin policy',
  'PUT /api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance': 'admin policy',
  'PATCH /api/admin/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}':
    'admin policy',
  'GET /api/admin/missing-attendance': 'admin none',
  'GET /api/admin/sections/{sectionId}/past-class-sessions': 'admin policy',
  'POST /api/admin/students': 'admin none',
  'POST /api/admin/students/{studentId}/enrollments': 'admin policy',
  'POST /api/admin/students/{studentId}/enrollments/{enrollmentId}/transfer': 'admin policy',
  'POST /api/admin/students/{studentId}/enrollments/{enrollmentId}/end': 'admin policy',
  'PUT /api/admin/students/{studentId}/guardians/{guardianId}': 'admin policy',
  'DELETE /api/admin/students/{studentId}/guardians/{guardianId}': 'admin policy',
  'GET /api/admin/settings': 'admin none',
  'PUT /api/admin/settings': 'admin none',
  'GET /api/auth/me': `${ALL_ROLES} none`,
  'POST /api/auth/password': `${ALL_ROLES} none`,
  'POST /api/auth/reauth': `${ALL_ROLES} none`,
  'POST /api/auth/role': `${ALL_ROLES} none`,
};

/**
 * Second-factor routes (T0.5b), with the purpose of the step that may call them. Adding one is a
 * reviewed change.
 */
const PENDING_ROUTES: Readonly<Record<string, string>> = {
  'POST /api/auth/mfa/totp': 'pending verify',
  'POST /api/auth/mfa/passkey/options': 'pending verify',
  'POST /api/auth/mfa/passkey': 'pending verify',
  'POST /api/auth/mfa/code': 'pending verify',
  'POST /api/auth/mfa/enroll/totp': 'pending enroll',
  'POST /api/auth/mfa/enroll/totp/confirm': 'pending enroll',
  'POST /api/auth/mfa/enroll/passkey/options': 'pending enroll',
  'POST /api/auth/mfa/enroll/passkey': 'pending enroll',
};

/** The roles and ownership kind of a declared route, in the form the lists above use. */
function describeAccess(key: string): string {
  const declaration = declaredRoutes().get(key);
  if (declaration === undefined || declaration.access === 'public') return 'public';
  if (declaration.access === 'pending') return `pending ${declaration.purpose}`;
  return `${[...declaration.roles].sort((a, b) => ALL_ROLES.indexOf(a) - ALL_ROLES.indexOf(b)).join(',')} ${declaration.ownership.kind}`;
}

const app = createApp(NO_DB_DEPS, { logSink: () => {} });
const contract = app.getOpenAPI31Document({ openapi: '3.1.0', info: { title: 't', version: '0' } });

const toOpenApiPath = (path: string): string => path.replaceAll(/:(\w+)/g, '{$1}');

// A route's own middleware is registered as extra entries on the same method and path.
const served = [
  ...new Set(
    app.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => routeKey(route.method, toOpenApiPath(route.path))),
  ),
];

const documented = Object.entries(contract.paths ?? {}).flatMap(([path, item]) =>
  Object.keys(item ?? {}).map((method) => routeKey(method, path)),
);

describe('route inventory', () => {
  it('serves at least one route, so the checks below are not vacuous', () => {
    expect(served.length).toBeGreaterThan(0);
  });

  it('serves only routes that are in the contract', () => {
    expect(served.filter((key) => !documented.includes(key))).toEqual([]);
  });

  it('documents only routes declared through defineRoute', () => {
    expect(documented.filter((key) => !declaredRoutes().has(key))).toEqual([]);
  });

  it('has exactly the reviewed public routes', () => {
    const publicServed = served.filter((key) => declaredRoutes().get(key)?.access === 'public');
    expect(publicServed.sort()).toEqual([...PUBLIC_ROUTES].sort());
  });

  it('has exactly the reviewed authenticated routes, with their roles and ownership kind', () => {
    const authenticated = served.filter(
      (key) => declaredRoutes().get(key)?.access === 'authenticated',
    );
    expect(Object.fromEntries(authenticated.map((key) => [key, describeAccess(key)]))).toEqual(
      AUTHENTICATED_ROUTES,
    );
    expect(served.length).toBe(
      PUBLIC_ROUTES.length +
        Object.keys(AUTHENTICATED_ROUTES).length +
        Object.keys(PENDING_ROUTES).length,
    );
  });

  it('has exactly the reviewed pending routes, with their purpose', () => {
    const pending = served.filter((key) => declaredRoutes().get(key)?.access === 'pending');
    expect(Object.fromEntries(pending.map((key) => [key, describeAccess(key)]))).toEqual(
      PENDING_ROUTES,
    );
  });

  it('never gives a route with path parameters the "none" ownership', () => {
    for (const [key, declaration] of declaredRoutes()) {
      if (declaration.access === 'authenticated' && declaration.ownership.kind === 'none') {
        expect(key, key).not.toMatch(/\{\w+\}/);
      }
    }
  });

  it('has exactly one complete access-case table for every route the app serves', () => {
    const tables = PRODUCTION_ACCESS_CASES.map((table) => table.route);
    expect(new Set(tables).size).toBe(tables.length);
    expect([...tables].sort()).toEqual([...served].sort());
    for (const table of PRODUCTION_ACCESS_CASES) {
      expect(tableProblems(table, declaredRoutes().get(table.route)), table.route).toEqual([]);
    }
  });

  it('applies middleware to every path, not just /api', () => {
    const middleware = app.routes.filter((route) => route.method === 'ALL').map((r) => r.path);
    expect(new Set(middleware)).toEqual(new Set(['/*']));
  });
});
