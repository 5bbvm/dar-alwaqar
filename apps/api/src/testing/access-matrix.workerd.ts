// The access-matrix runner (D-086). Given a route's declared access and a module's cases, it generates
// the tests, so no route's authorization is tested by hand-written one-offs:
//
// - generated with no case: anonymous and stale-cookie give 401; every role the route does not allow
//   gives 403; a caller who owes a password change gets 403 unless the route allows it; an expired
//   re-authentication gives 403 where the route requires a recent one;
// - from the table: one allowed (or own) case per declared role, and on a policy route a foreign case
//   per role whose 404 body equals the body for a resource that does not exist.
//
// The runner fails the table if it omits any of that, or names a route nobody declared. Denied and
// foreign requests that are not GETs must not write (the sliding-expiry touch aside, D-080).
// An admin session is refused (401) until T0.5b adds MFA: T0.5b updates those expectations.
import { ROLES, type Role } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { randomId } from '../platform/crypto/tokens.ts';
import { clearedSessionCookie } from '../platform/http/auth.ts';
import { declaredRoutes } from '../platform/http/define-route.ts';
import {
  type AccessCase,
  type CaseRequest,
  fill,
  type RouteAccessCases,
  tableProblems,
  withoutRequestFields,
} from './access-matrix.ts';
import { type Fixture, PASSWORD } from './accounts-fixture.workerd.ts';
import { type recordingDatabase, seedSession, send } from './harness.ts';

const MINUTE = 60_000;
const TOUCH = /^UPDATE sessions SET last_seen_at/;
/** The session touch is the one platform-owned write a request may cause without changing data. */
const writesOf = (recorder: ReturnType<typeof recordingDatabase>): string[] =>
  recorder.writes.filter((text) => !TOUCH.test(text));

export interface MatrixHarness {
  /** Built with `createFixture(..., { appDb: recorder.db })`. */
  readonly fixture: Fixture;
  readonly recorder: ReturnType<typeof recordingDatabase>;
}

interface Caller {
  readonly role: Role;
  readonly token: string;
  readonly personId: string;
}

export function accessMatrix(harness: MatrixHarness, table: RouteAccessCases): void {
  const { fixture, recorder } = harness;
  const [method = '', routePath = ''] = table.route.split(' ');
  const declaration = declaredRoutes().get(table.route);
  const problems = tableProblems(table, declaration);

  describe(table.route, () => {
    it('has a complete table that names a declared route', () => {
      expect(problems).toEqual([]);
    });
    if (declaration === undefined || problems.length > 0) return;

    const isRead = method === 'GET' || method === 'HEAD';

    const caller = async (
      role: Role,
      options: { mustChangePassword?: boolean; reauthAt?: number | null } = {},
    ): Promise<Caller> => {
      const account = await fixture.account({
        roles: [role],
        ...(options.mustChangePassword === true ? { mustChangePassword: true } : {}),
      });
      const token = await seedSession(fixture.db, {
        personId: account.personId,
        role,
        ...(options.reauthAt === undefined ? {} : { reauthAt: options.reauthAt }),
      });
      return { role, token, personId: account.personId };
    };

    const resolve = async (request: CaseRequest | undefined, who: Caller | null) => {
      const other = await fixture.account({ roles: ['student'] });
      const vars = {
        self: who?.personId ?? randomId(),
        other: other.personId,
        missing: randomId(),
        role: who?.role ?? 'student',
        password: PASSWORD,
      };
      return {
        path: fill(request?.path ?? routePath, vars) as string,
        body: request?.body === undefined ? undefined : fill(request.body, vars),
        vars,
      };
    };

    const call = async (request: CaseRequest | undefined, who: Caller | null, token?: string) => {
      const filled = await resolve(request, who);
      recorder.writes.length = 0;
      const response = await send(fixture.app, filled.path, {
        method,
        ...(filled.body === undefined ? {} : { body: filled.body }),
        token: token ?? who?.token ?? null,
      });
      return { response, filled };
    };

    const unchanged = (label: string): void => {
      if (!isRead) expect(writesOf(recorder), `${label} must not write`).toEqual([]);
    };

    /** The request every generated denial reuses: the route's first allowed or own case. */
    const firstAllowed = table.cases.find(
      (candidate): candidate is Extract<AccessCase, { kind: 'allowed' | 'own' | 'public' }> =>
        candidate.kind === 'allowed' || candidate.kind === 'own' || candidate.kind === 'public',
    );

    if (declaration.access === 'public') {
      it('reaches the handler without a session and is never refused for lack of one', async () => {
        const { response } = await call(firstAllowed?.request, null);
        expect(response.status).toBe(firstAllowed?.kind === 'public' ? firstAllowed.status : -1);
        if (response.headers.get('content-type')?.includes('json')) {
          const body = (await response.json()) as { code?: unknown };
          expect(['unauthenticated', 'forbidden']).not.toContain(body.code);
        }
      });
      return;
    }

    it('answers 401 with no cookie, and does not set one', async () => {
      const { response } = await call(firstAllowed?.request, null);
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
      unchanged('an anonymous request');
    });

    it('answers 401 for a cookie that does not resolve, and clears it', async () => {
      const { response } = await call(firstAllowed?.request, null, 'E'.repeat(43));
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBe(clearedSessionCookie());
      unchanged('a stale cookie');
    });

    for (const role of ROLES.filter((candidate) => !declaration.roles.includes(candidate))) {
      it(`refuses ${role}, which the route does not allow`, async () => {
        const who = await caller(role);
        const { response } = await call(firstAllowed?.request, who);
        // An admin session is refused until T0.5b (the resolver), so it never reaches the role check.
        if (role === 'admin') {
          expect(response.status).toBe(401);
        } else {
          expect(response.status).toBe(403);
          expect(await response.json()).toMatchObject({ code: 'forbidden' });
        }
        unchanged(`${role}`);
      });
    }

    // The guard checks the active role, never the roles held: an account holding an allowed role but
    // active in a denied one is refused, and the same account active in the allowed role gets through.
    const allowedCase = table.cases.find(
      (candidate): candidate is Extract<AccessCase, { kind: 'allowed' | 'own' }> =>
        (candidate.kind === 'allowed' || candidate.kind === 'own') && candidate.role !== 'admin',
    );
    if (allowedCase !== undefined) {
      const deniedRoles = ROLES.filter(
        (candidate) => candidate !== 'admin' && !declaration.roles.includes(candidate),
      );
      for (const denied of deniedRoles) {
        it(`refuses an account holding ${allowedCase.role} while it is active as ${denied}`, async () => {
          const account = await fixture.account({ roles: [allowedCase.role, denied] });
          const asDenied: Caller = {
            role: denied,
            personId: account.personId,
            token: await seedSession(fixture.db, { personId: account.personId, role: denied }),
          };
          const refused = await call(allowedCase.request, asDenied);
          expect(refused.response.status).toBe(403);
          expect(await refused.response.json()).toMatchObject({ code: 'forbidden' });
          unchanged(`an account active as ${denied}`);
          const asAllowed: Caller = {
            role: allowedCase.role,
            personId: account.personId,
            token: await seedSession(fixture.db, {
              personId: account.personId,
              role: allowedCase.role,
            }),
          };
          expect((await call(allowedCase.request, asAllowed)).response.status).toBe(
            allowedCase.status,
          );
        });
      }
    }

    const probeRole = declaration.roles.find((role) => role !== 'admin');
    if (probeRole !== undefined) {
      it(
        declaration.duringPasswordChange
          ? 'lets a caller who owes a password change through, as the route declares'
          : 'refuses a caller who owes a password change',
        async () => {
          const who = await caller(probeRole, { mustChangePassword: true });
          const { response } = await call(firstAllowed?.request, who);
          if (declaration.duringPasswordChange) {
            expect(response.status).toBe(
              firstAllowed && 'status' in firstAllowed ? firstAllowed.status : -1,
            );
          } else {
            expect(response.status).toBe(403);
            expect(await response.json()).toMatchObject({ code: 'password_change_required' });
            unchanged('a caller who owes a password change');
          }
        },
      );

      if (declaration.reauthWithinMs !== undefined) {
        const window = declaration.reauthWithinMs;
        it('refuses a stale re-authentication, and accepts one inside the window', async () => {
          const stale = await caller(probeRole, { reauthAt: Date.now() - window - MINUTE });
          const refused = await call(firstAllowed?.request, stale);
          expect(refused.response.status).toBe(403);
          expect(await refused.response.json()).toMatchObject({ code: 'reauth_required' });
          unchanged('a stale re-authentication');
          const never = await caller(probeRole, { reauthAt: null });
          expect((await call(firstAllowed?.request, never)).response.status).toBe(403);
        });
      }
    }

    for (const accessCase of table.cases) {
      if (accessCase.kind === 'allowed' || accessCase.kind === 'own') {
        it(`${accessCase.role === 'admin' ? 'refuses the admin session (until T0.5b) for' : 'lets'} ${accessCase.role} ${accessCase.role === 'admin' ? 'on' : 'through'}${accessCase.kind === 'own' ? ' their own resource' : ''}`, async () => {
          const who = await caller(accessCase.role);
          const { response } = await call(accessCase.request, who);
          // An admin session is refused until T0.5b adds MFA (D-079).
          expect(response.status).toBe(accessCase.role === 'admin' ? 401 : accessCase.status);
        });
      }
      if (accessCase.kind === 'foreign') {
        it(`gives ${accessCase.role} the same 404 for a foreign resource as for a missing one`, async () => {
          const who = await caller(accessCase.role);
          if (accessCase.role === 'admin') {
            expect((await call(accessCase.request, who)).response.status).toBe(401);
            return;
          }
          const foreign = await call(accessCase.request, who);
          expect(foreign.response.status).toBe(404);
          unchanged('a foreign resource');
          const missing = await call(
            {
              ...accessCase.request,
              path: (accessCase.request.path ?? routePath).replaceAll('{other}', '{missing}'),
            },
            who,
          );
          expect(missing.response.status).toBe(404);
          expect(withoutRequestFields(await foreign.response.json())).toEqual(
            withoutRequestFields(await missing.response.json()),
          );
        });
      }
    }
  });
}
