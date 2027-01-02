// The access-matrix runner (D-086). Given a route's declared access and a module's cases, it generates
// the tests, so no route's authorization is tested by hand-written one-offs:
//
// - generated with no case: anonymous and stale-cookie give 401; every role the route does not allow
//   gives 403; a caller who owes a password change gets 403 unless the route allows it; an expired
//   re-authentication gives 403 where the route requires a recent one;
// - from the table: one allowed (or own) case per declared role, and on a policy route a foreign case
//   per role whose 404 body equals the body for a resource that does not exist.
//
// - for every session route: an account holding the admin role whose session never completed the
//   second factor (`mfa_at` NULL) gives 401, whatever its active role (T0.5b);
// - for a pending route (T0.5b): no cookie, a session cookie alone, a stale, expired or non-admin
//   step give 401; a step of the other purpose gives 403; the table's one case gets through.
//
// The runner fails the table if it omits any of that, or names a route nobody declared. Denied and
// foreign requests that are not GETs must not write (the sliding-expiry touch aside, D-080).
import { addDays, centerDate, ROLES, type Role } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '../platform/crypto/digest.ts';
import { randomId } from '../platform/crypto/tokens.ts';
import { sql } from '../platform/db/sql.ts';
import { clearedSessionCookie } from '../platform/http/auth.ts';
import { declaredRoutes } from '../platform/http/define-route.ts';
import { clearedPendingCookie } from '../platform/http/pending.ts';
import {
  type AccessCase,
  type CaseRequest,
  fill,
  type RouteAccessCases,
  tableProblems,
  withoutRequestFields,
} from './access-matrix.ts';
import { type Fixture, PASSWORD } from './accounts-fixture.workerd.ts';
import { type recordingDatabase, seedMfaState, seedPending, seedSession, send } from './harness.ts';

/** In a foreign case, whom the request names: everyone here is a stranger to the caller's right. */
const FOREIGN = /\{(?:other|peer|erased|unowned)\}/g;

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
      const peer = await fixture.account({ roles: ['admin'] });
      const erased = randomId();
      await fixture.db.run(
        sql`INSERT INTO people (id, status, created_at, updated_at, erased_at)
            VALUES (${erased}, 'anonymised', 1, 1, 1)`,
      );
      const student = randomId();
      await fixture.db.commit([
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${student}, 'Synthetic Student', 'male', 'active', 1, 1)`,
        sql`INSERT INTO students (person_id, created_at) VALUES (${student}, 1)`,
      ]);
      const section = randomId();
      await fixture.db.run(
        sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
            VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      );
      const [enrolled, enrollment, today] = [randomId(), randomId(), centerDate(Date.now())];
      const stayed = randomId();
      await fixture.db.commit([
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${enrolled}, 'Synthetic Student', 'male', 'active', 1, 1)`,
        sql`INSERT INTO students (person_id, created_at) VALUES (${enrolled}, 1)`,
        sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
            VALUES (${stayed}, ${`Synthetic ${stayed}`}, 'male', 'active', 1, 1, 1)`,
        sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
            VALUES (${enrollment}, ${enrolled}, ${stayed}, ${today}, 1)`,
      ]);
      const [meeting, closure] = [randomId(), randomId()];
      await fixture.db.commit([
        sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
            VALUES (${meeting}, ${`Synthetic ${meeting}`}, 'male', 'active', 1, 1, 1)`,
        sql`INSERT INTO section_schedule
              (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
            VALUES (${randomId()}, ${meeting}, CAST(strftime('%w', ${today}) AS INTEGER), 960, 1050,
              ${today}, NULL)`,
        // Another case may have closed the center on a day this one needs.
        sql`DELETE FROM center_closures`,
        sql`INSERT INTO center_closures (id, starts_on, ends_on, label, created_at)
            VALUES (${closure}, '2000-01-01', '2000-01-01', 'Synthetic', 1)`,
      ]);
      // A lesson that is on all day, so a teacher may act on it: the caller's, and another teacher's.
      const [lesson, unowned] = [randomId(), randomId()];
      const [stranger, pupil] = [randomId(), randomId()];
      await fixture.db.commit([
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${stranger}, 'Synthetic Teacher', 'male', 'active', 1, 1),
                   (${pupil}, 'Synthetic Student', 'male', 'active', 1, 1)`,
        sql`INSERT INTO students (person_id, created_at) VALUES (${pupil}, 1)`,
        ...[lesson, unowned].flatMap((id) => [
          sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
              VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1, 1)`,
          sql`INSERT INTO section_schedule
                (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
              VALUES (${randomId()}, ${id}, CAST(strftime('%w', ${today}) AS INTEGER), 0, 1440, ${today}, NULL)`,
          sql`INSERT INTO section_teachers (section_id, teacher_id, created_at)
              VALUES (${id}, ${id === lesson && who !== null ? who.personId : stranger}, 1)`,
        ]),
        sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
            VALUES (${randomId()}, ${pupil}, ${lesson}, ${today}, 1)`,
      ]);
      // A class of the caller's whose attendance was sent, with one student: a parent's own child.
      const [sent, sentSession, marked] = [randomId(), randomId(), randomId()];
      await fixture.db.commit([
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${marked}, 'Synthetic Student', 'male', 'active', 1, 1)`,
        sql`INSERT INTO students (person_id, created_at) VALUES (${marked}, 1)`,
        sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
            VALUES (${sent}, ${`Synthetic ${sent}`}, 'male', 'active', 1, 1, 1)`,
        sql`INSERT INTO section_teachers (section_id, teacher_id, created_at)
            VALUES (${sent}, ${who?.personId ?? stranger}, 1)`,
        sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
            VALUES (${randomId()}, ${marked}, ${sent}, ${today}, 1)`,
        sql`INSERT INTO class_sessions (id, section_id, held_on, starts_minute, ends_minute, kind,
              status, submitted_at, version, created_at)
            VALUES (${sentSession}, ${sent}, ${today}, 0, 1440, 'extra', 'submitted', 1, 1, 1)`,
        sql`INSERT INTO attendance (session_id, student_id, status, version, updated_at)
            VALUES (${sentSession}, ${marked}, 'present', 1, 1)`,
        ...(who?.role === 'parent'
          ? [
              sql`INSERT INTO guardianships (student_id, guardian_id, created_at)
                  VALUES (${marked}, ${who.personId}, 1)`,
            ]
          : []),
      ]);
      const vars = {
        sent,
        marked,
        lesson,
        unowned,
        /** The list of the caller's lesson, as its page would send it. */
        roster: await sha256Hex(pupil),
        self: who?.personId ?? randomId(),
        other: other.personId,
        peer: peer.personId,
        erased,
        student,
        parent: (await fixture.account({ roles: ['parent'] })).personId,
        teacher: (await fixture.account({ roles: ['teacher'] })).personId,
        section,
        enrolled,
        enrollment,
        meeting,
        closure,
        today,
        tomorrow: addDays(today, 1),
        fresh: randomId(),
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

    const call = async (
      request: CaseRequest | undefined,
      who: Caller | null,
      token?: string,
      pendingToken?: string,
    ) => {
      const filled = await resolve(request, who);
      recorder.writes.length = 0;
      const response = await send(fixture.app, filled.path, {
        method,
        ...(filled.body === undefined ? {} : { body: filled.body }),
        token: token ?? who?.token ?? null,
        pendingToken: pendingToken ?? null,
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

    if (declaration.access === 'pending') {
      const pendingCase = table.cases.find(
        (candidate): candidate is Extract<AccessCase, { kind: 'pending' }> =>
          candidate.kind === 'pending',
      );
      const request = pendingCase?.request;
      const other = declaration.purpose === 'verify' ? 'enroll' : 'verify';
      const admin = async () => (await fixture.account({ roles: ['admin'] })).personId;

      it('answers 401 with no cookie, and does not set one', async () => {
        const { response } = await call(request, null);
        expect(response.status).toBe(401);
        expect(response.headers.get('set-cookie')).toBeNull();
        unchanged('an anonymous request');
      });
      it('answers 401 for a session cookie alone: a session is never a pending step', async () => {
        const personId = await admin();
        const token = await seedSession(fixture.db, { personId, role: 'admin' });
        const { response } = await call(request, null, token);
        expect(response.status).toBe(401);
        unchanged('a session cookie');
      });
      it('answers 401 for a live session token sent in the pending cookie', async () => {
        const personId = await admin();
        const token = await seedSession(fixture.db, { personId, role: 'admin' });
        const { response } = await call(request, null, undefined, token);
        expect(response.status).toBe(401);
        unchanged('a session token in the pending cookie');
      });
      it('answers 401 for a pending cookie that does not resolve, and clears it', async () => {
        const { response } = await call(request, null, undefined, 'E'.repeat(43));
        expect(response.status).toBe(401);
        expect(response.headers.get('set-cookie')).toBe(clearedPendingCookie());
        unchanged('a stale pending cookie');
      });
      it('answers 401 for an expired step, and for a step whose account no longer holds admin', async () => {
        const expired = await seedPending(fixture.db, {
          personId: await admin(),
          purpose: declaration.purpose,
          createdAt: Date.now() - 20 * MINUTE,
          expiresAt: Date.now() - 1,
        });
        expect((await call(request, null, undefined, expired)).response.status).toBe(401);
        const teacher = await fixture.account({ roles: ['teacher'] });
        const notAdmin = await seedPending(fixture.db, {
          personId: teacher.personId,
          purpose: declaration.purpose,
        });
        expect((await call(request, null, undefined, notAdmin)).response.status).toBe(401);
        unchanged('an expired or non-admin step');
      });
      it(`answers 403 for a ${other} step, and clears it`, async () => {
        const token = await seedPending(fixture.db, { personId: await admin(), purpose: other });
        const { response } = await call(request, null, undefined, token);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: 'forbidden' });
        expect(response.headers.get('set-cookie')).toBe(clearedPendingCookie());
        unchanged(`a ${other} step`);
      });
      it(`lets a live ${declaration.purpose} step through`, async () => {
        const personId = await admin();
        if (pendingCase?.phase !== undefined) {
          await seedMfaState(fixture.db, personId, pendingCase.phase);
        }
        const token = await seedPending(fixture.db, { personId, purpose: declaration.purpose });
        const { response } = await call(request, null, undefined, token);
        expect(response.status).toBe(pendingCase?.status ?? -1);
        if (pendingCase?.code !== undefined) {
          expect(await response.json()).toMatchObject({ code: pendingCase.code });
        }
      });
      return;
    }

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

    it('answers 401 for a live pending token sent in the session cookie', async () => {
      const account = await fixture.account({ roles: ['admin'] });
      const pending = await seedPending(fixture.db, {
        personId: account.personId,
        purpose: 'verify',
      });
      const { response } = await call(firstAllowed?.request, null, pending);
      expect(response.status).toBe(401);
      unchanged('a pending token in the session cookie');
    });

    it('answers 401 for an admin holder whose session never completed the second factor, and clears it', async () => {
      const role = declaration.roles[0] ?? 'admin';
      const account = await fixture.account({
        roles: role === 'admin' ? ['admin'] : ['admin', role],
      });
      const token = await seedSession(fixture.db, {
        personId: account.personId,
        role,
        mfaAt: null,
      });
      const { response } = await call(firstAllowed?.request, null, token);
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBe(clearedSessionCookie());
      unchanged('a session without the second factor');
    });

    for (const role of ROLES.filter((candidate) => !declaration.roles.includes(candidate))) {
      it(`refuses ${role}, which the route does not allow`, async () => {
        const who = await caller(role);
        const { response } = await call(firstAllowed?.request, who);
        expect(response.status).toBe(403);
        expect(await response.json()).toMatchObject({ code: 'forbidden' });
        unchanged(`${role}`);
      });
    }

    // The guard checks the active role, never the roles held: an account holding an allowed role but
    // active in a denied one is refused, and the same account active in the allowed role gets through.
    const allowedCase = table.cases.find(
      (candidate): candidate is Extract<AccessCase, { kind: 'allowed' | 'own' }> =>
        candidate.kind === 'allowed' || candidate.kind === 'own',
    );
    if (allowedCase !== undefined) {
      const deniedRoles = ROLES.filter((candidate) => !declaration.roles.includes(candidate));
      for (const denied of deniedRoles) {
        it(`refuses an account holding ${allowedCase.role} while it is active as ${denied}`, async () => {
          const account = await fixture.account({ roles: [allowedCase.role, denied] });
          const asDenied: Caller = {
            role: denied,
            personId: account.personId,
            token: await seedSession(fixture.db, {
              personId: account.personId,
              role: denied,
              mfaAt: Date.now(),
            }),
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
              mfaAt: Date.now(),
            }),
          };
          expect((await call(allowedCase.request, asAllowed)).response.status).toBe(
            allowedCase.status,
          );
        });
      }
    }

    const probeRole = declaration.roles[0];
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
        it(`lets ${accessCase.role} through${accessCase.kind === 'own' ? ' to their own resource' : ''}`, async () => {
          const who = await caller(accessCase.role);
          const { response } = await call(accessCase.request, who);
          expect(response.status).toBe(accessCase.status);
        });
      }
      if (accessCase.kind === 'foreign') {
        it(`gives ${accessCase.role} the same 404 for a foreign resource as for a missing one`, async () => {
          const who = await caller(accessCase.role);
          const foreign = await call(accessCase.request, who);
          expect(foreign.response.status).toBe(404);
          unchanged('a foreign resource');
          const missing = await call(
            {
              path: (accessCase.request.path ?? routePath).replaceAll(FOREIGN, '{missing}'),
              ...(accessCase.request.body === undefined
                ? {}
                : {
                    body: JSON.parse(
                      JSON.stringify(accessCase.request.body).replaceAll(FOREIGN, '{missing}'),
                    ) as unknown,
                  }),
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
