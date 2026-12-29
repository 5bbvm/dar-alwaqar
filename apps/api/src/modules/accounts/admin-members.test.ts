// The admins themselves, through the real routes (T1.3c), in workerd: the whole path of a new admin, who is out
// of reach, and the takeovers each guard exists for. A race is made certain, not likely: the other write runs
// right before the guarded batch. Synthetic data only.
import type { Role } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sharedDb,
  TEST_ACCOUNTS,
} from '../../testing/accounts-fixture.workerd.ts';
import { pendingTokenFrom, seedSession, send, tokenFrom } from '../../testing/harness.ts';
import {
  auditOf,
  countRows,
  enrolledAdmin,
  enrolPasskey,
  enrolTotp,
  mfaStateOf,
} from '../../testing/mfa-fixture.workerd.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';

const fx = createFixture();

/** An app that lets `before` happen right before its first batch: the other request that got there first. */
const racingApp = (before: () => Promise<unknown>) => {
  let pending: (() => Promise<unknown>) | null = before;
  const appDb: Database = {
    ...sharedDb,
    commit: async (statements) => {
      const first = pending;
      pending = null;
      await first?.();
      return sharedDb.commit(statements);
    },
  };
  return createFixture(TEST_ACCOUNTS, [], { appDb }).app;
};

async function admin(roles: readonly Role[] = ['admin'], reauthAt?: number | null) {
  const account = await fx.account({ roles: [...roles] });
  const token = await seedSession(fx.db, {
    personId: account.personId,
    role: 'admin',
    ...(reauthAt === undefined ? {} : { reauthAt }),
  });
  return { ...account, token };
}
type Admin = { readonly personId: string; readonly token: string };

const act = (who: Admin, path: string, body?: unknown, app = fx.app) =>
  send(app, `/api/admin/admins${path}`, {
    method: 'POST',
    token: who.token,
    ...(body === undefined ? {} : { body }),
  });
const remove = (who: Admin, id: string, app = fx.app) =>
  send(app, `/api/admin/admins/${id}`, { method: 'DELETE', token: who.token });
const peerReset = (who: Admin, personId: string) =>
  send(fx.app, '/api/admin/mfa/reset', { body: { personId }, token: who.token });
const me = (token: string) => send(fx.app, '/api/auth/me', { token });

const Slip = z.strictObject({
  personId: z.string(),
  fullName: z.string(),
  loginCode: z.string(),
  temporaryPassword: z.string(),
  expiresAt: z.number(),
  enrolmentCode: z.string(),
  enrolmentCodeExpiresAt: z.number(),
});
type Slip = z.infer<typeof Slip>;
const slipOf = async (response: Response): Promise<Slip> => Slip.parse(await response.json());
const answer = async (response: Response) => ({
  status: response.status,
  code: ((await response.json()) as { code: string }).code,
});

const newAdmin = () => ({ personId: randomId(), fullName: 'Synthetic Admin', gender: 'male' });
const add = async (who: Admin): Promise<Slip> => slipOf(await act(who, '', newAdmin()));

/** From the password to an open enrolment step, with the code. */
async function openEnrolment(slip: Pick<Slip, 'loginCode' | 'enrolmentCode'>, password: string) {
  const login = await fx.login(slip.loginCode, password);
  expect(login.status).toBe(202);
  expect(await login.json()).toEqual({ stage: 'verify', factors: ['code'] });
  const opened = await send(fx.app, '/api/auth/mfa/code', {
    body: { code: slip.enrolmentCode },
    pendingToken: pendingTokenFrom(login) ?? '',
  });
  expect(opened.status).toBe(202);
  return pendingTokenFrom(opened) ?? '';
}
async function enrol(step: string): Promise<string> {
  await enrolTotp(fx, step);
  const done = await enrolPasskey(fx, step, await createSoftAuthenticator());
  expect(done.status).toBe(200);
  return tokenFrom(done) ?? '';
}

const actionsOf = async (personId: string) =>
  (await auditOf(fx.db, personId)).map(({ action }) => action);
const accountOf = (personId: string) =>
  fx.db.first(
    sql`SELECT status, password_hash AS hash, must_change_password AS mustChange
        FROM accounts WHERE person_id = ${personId}`,
    z.object({ status: z.string(), hash: z.string(), mustChange: z.number() }),
  );
const rolesOf = async (personId: string) =>
  (
    await fx.db.all(
      sql`SELECT role FROM account_roles WHERE person_id = ${personId} ORDER BY role`,
      z.object({ role: z.string() }),
    )
  ).map(({ role }) => role);
const signOut = (who: Admin) =>
  sharedDb.run(sql`DELETE FROM sessions WHERE person_id = ${who.personId}`);

describe('adding an admin', () => {
  it('takes them from the slip and the code to their own password and an admin session', async () => {
    const who = await admin();
    const response = await act(who, '', newAdmin());
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const slip = await slipOf(response);
    expect(await rolesOf(slip.personId)).toEqual(['admin']);
    // Never the grant that lets a password alone set up the second factor.
    expect(await mfaStateOf(fx.db, slip.personId)).toMatchObject({ phase: 'recovering' });

    const session = await enrol(await openEnrolment(slip, slip.temporaryPassword));
    expect(await (await me(session)).json()).toMatchObject({
      activeRole: 'admin',
      mustChangePassword: true,
    });
    // The forced change comes before anything else.
    expect((await act({ personId: slip.personId, token: session }, '', newAdmin())).status).toBe(
      403,
    );
    const changed = await send(fx.app, '/api/auth/password', {
      body: { newPassword: 'bright lantern garden' },
      token: session,
    });
    expect(changed.status).toBe(200);
    const list = await send(fx.app, '/api/admin/admins/members', {
      token: tokenFrom(changed) ?? '',
    });
    expect(list.status).toBe(200);
    expect(await actionsOf(slip.personId)).toEqual([
      'admin.added',
      'mfa.recovery_used',
      'mfa.enrolled',
      'account.password_changed',
    ]);
  });

  it('is refused when repeated, and changes nothing', async () => {
    const who = await admin();
    const request = newAdmin();
    expect((await act(who, '', request)).status).toBe(201);
    const before = await accountOf(request.personId);
    expect(await answer(await act(who, '', request))).toEqual({
      status: 409,
      code: 'already_exists',
    });
    expect(await accountOf(request.personId)).toEqual(before);
  });

  it('creates nobody for an admin signed out right before', async () => {
    const who = await admin();
    const request = newAdmin();
    const response = await act(
      who,
      '',
      request,
      racingApp(() => signOut(who)),
    );
    expect((await answer(response)).status).toBe(401);
    expect(await accountOf(request.personId)).toBeNull();
  });
});

describe('promoting an account', () => {
  it('keeps the password, ends the sessions, and opens only with the code', async () => {
    const who = await admin();
    const teacher = await fx.account({ roles: ['teacher'] });
    const old = await seedSession(fx.db, { personId: teacher.personId, role: 'teacher' });
    const response = await act(who, `/${teacher.personId}/promote`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const { enrolmentCode } = (await response.json()) as { enrolmentCode: string };
    expect((await me(old)).status).toBe(401);
    expect(await rolesOf(teacher.personId)).toEqual(['admin', 'teacher']);
    const step = await openEnrolment({ loginCode: teacher.loginCode, enrolmentCode }, PASSWORD);
    expect((await me(await enrol(step))).status).toBe(200);
  });

  it('gives no admin session to a sign-in that was already under way', async () => {
    const who = await admin();
    const teacher = await fx.account({ roles: ['teacher'] });
    const app = racingApp(() => act(who, `/${teacher.personId}/promote`));
    const login = await send(app, '/api/auth/login', {
      body: { code: teacher.loginCode, password: PASSWORD },
    });
    expect(await rolesOf(teacher.personId)).toEqual(['admin', 'teacher']);
    const token = tokenFrom(login);
    if (token !== null) expect((await me(token)).status).toBe(401);
  });

  it('refuses an account that still owes its first password change', async () => {
    const who = await admin();
    const { personId } = await fx.account({ roles: ['teacher'], mustChangePassword: true });
    expect(await answer(await act(who, `/${personId}/promote`))).toEqual({
      status: 409,
      code: 'stale_version',
    });
    expect(await rolesOf(personId)).toEqual(['teacher']);
  });

  it.each([
    ['its password was reset', sql`must_change_password = 1`],
    ['it was disabled', sql`status = 'disabled'`],
  ] as const)('promotes nobody when %s right before', async (_label, change) => {
    const who = await admin();
    const { personId } = await fx.account({ roles: ['teacher'] });
    const app = racingApp(() =>
      sharedDb.run(sql`UPDATE accounts SET ${change} WHERE person_id = ${personId}`),
    );
    expect((await answer(await act(who, `/${personId}/promote`, undefined, app))).status).toBe(409);
    expect(await rolesOf(personId)).toEqual(['teacher']);
    expect(await mfaStateOf(fx.db, personId)).toBeNull();
  });
});

it.each(['promote', 'reissue'] as const)(
  'does nothing (%s) for an admin signed out right before',
  async (action) => {
    const who = await admin();
    const personId =
      action === 'reissue'
        ? (await add(who)).personId
        : (await fx.account({ roles: ['teacher'] })).personId;
    const before = { account: await accountOf(personId), roles: await rolesOf(personId) };
    const app = racingApp(() => signOut(who));
    const response = await act(who, `/${personId}/${action}`, undefined, app);
    expect((await answer(response)).status).toBe(401);
    expect({ account: await accountOf(personId), roles: await rolesOf(personId) }).toEqual(before);
  },
);

describe('a new slip and code', () => {
  it('replace the old ones after the enrolment step lapsed', async () => {
    const who = await admin();
    const first = await add(who);
    await openEnrolment(first, first.temporaryPassword);
    await fx.db.run(sql`DELETE FROM mfa_pending WHERE person_id = ${first.personId}`);
    // The code is spent, so the slip alone no longer opens anything.
    expect(await answer(await fx.login(first.loginCode, first.temporaryPassword))).toEqual({
      status: 403,
      code: 'mfa_grant_required',
    });
    const response = await act(who, `/${first.personId}/reissue`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const second = await slipOf(response);
    expect(second.loginCode).toBe(first.loginCode);
    expect((await fx.login(first.loginCode, first.temporaryPassword)).status).toBe(401);
    await enrol(await openEnrolment(second, second.temporaryPassword));
    expect(await actionsOf(first.personId)).toContain('admin.reissued');
  });

  /** An admin who was added here and finished enrolling, whatever happened to them since. */
  async function finished(who: Admin): Promise<string> {
    const slip = await add(who);
    await enrol(await openEnrolment(slip, slip.temporaryPassword));
    return slip.personId;
  }
  const refused = async (who: Admin, personId: string, app = fx.app) => {
    const before = await accountOf(personId);
    expect(await answer(await act(who, `/${personId}/reissue`, undefined, app))).toEqual({
      status: 409,
      code: 'stale_version',
    });
    expect((await accountOf(personId))?.hash).toBe(before?.hash);
  };

  it('are refused for an admin who finished, also after a colleague reset their second factor', async () => {
    const who = await admin();
    const personId = await finished(who);
    await refused(who, personId);
    expect((await peerReset(who, personId)).status).toBe(200);
    await refused(who, personId);
  });

  it('are refused after a restore removed the second factor, and after a break-glass', async () => {
    const who = await admin();
    const restored = await finished(who);
    await fx.db.run(sql`DELETE FROM mfa_state WHERE person_id = ${restored}`);
    expect((await peerReset(who, restored)).status).toBe(200);
    await refused(who, restored);

    // Never finished, then reset by the operator or after a restore: from there on only the operator hands
    // out a password.
    const { personId } = await add(who);
    const { personId: cleared } = await add(who);
    await fx.db.run(sql`INSERT INTO audit_log
        (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        VALUES (1, NULL, 'mfa.cleared_after_restore', 'person', ${cleared}, ${randomId()}, '{"origin":"data-fix"}')`);
    await refused(who, cleared);
    await fx.db.run(sql`INSERT INTO audit_log
        (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        VALUES (1, NULL, 'mfa.break_glass', 'person', ${personId}, ${randomId()}, '{"origin":"maintenance"}')`);
    await refused(who, personId);
  });

  it('are refused for an admin who was not added here', async () => {
    const who = await admin();
    await refused(who, (await admin()).personId);
    await refused(who, (await enrolledAdmin(fx)).account.personId);
  });

  it('are refused when the enrolment finishes right before', async () => {
    const who = await admin();
    const slip = await add(who);
    const step = await openEnrolment(slip, slip.temporaryPassword);
    await refused(
      who,
      slip.personId,
      racingApp(() => enrol(step)),
    );
    expect(await mfaStateOf(fx.db, slip.personId)).toMatchObject({ phase: 'active' });
  });

  it('are given again to an admin who finished, was removed, and was added again', async () => {
    const who = await admin();
    const personId = await finished(who);
    await fx.db.run(
      sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, 'teacher')`,
    );
    await fx.db.run(
      sql`UPDATE accounts SET must_change_password = 0 WHERE person_id = ${personId}`,
    );
    expect((await remove(who, personId)).status).toBe(204);
    expect((await act(who, `/${personId}/promote`)).status).toBe(200);
    expect((await act(who, `/${personId}/reissue`)).status).toBe(200);
  });

  it('of two at once, only one is handed over', async () => {
    const who = await admin();
    const { personId } = await add(who);
    await refusedAfterAnother(who, personId);
    expect(
      (await actionsOf(personId)).filter((action) => action === 'admin.reissued'),
    ).toHaveLength(1);
  });
  const refusedAfterAnother = async (who: Admin, personId: string) => {
    const app = racingApp(() => act(who, `/${personId}/reissue`));
    expect(await answer(await act(who, `/${personId}/reissue`, undefined, app))).toEqual({
      status: 409,
      code: 'stale_version',
    });
  };

  it('are given again to someone removed and then promoted, until they finish', async () => {
    const who = await admin();
    const { personId } = await fx.account({ roles: ['teacher'] });
    expect((await act(who, `/${personId}/promote`)).status).toBe(200);
    expect((await remove(who, personId)).status).toBe(204);
    expect((await act(who, `/${personId}/reissue`)).status).toBe(404);
    expect((await act(who, `/${personId}/promote`)).status).toBe(200);
    expect((await act(who, `/${personId}/reissue`)).status).toBe(200);
  });
});

/** Each request is right when it is read, and the other one gets there first. */
describe('an admin changed by someone else right before', () => {
  const taught = async () => (await admin(['admin', 'teacher'])).personId;
  const entries = async (personId: string, action: string) =>
    (await actionsOf(personId)).filter((one) => one === action).length;

  it('is not removed when the only other role went', async () => {
    const who = await admin();
    const personId = await taught();
    const app = racingApp(() =>
      send(fx.app, `/api/admin/accounts/${personId}/roles/teacher`, {
        method: 'DELETE',
        token: who.token,
      }),
    );
    expect(await answer(await remove(who, personId, app))).toEqual({
      status: 409,
      code: 'last_role',
    });
    expect(await rolesOf(personId)).toEqual(['admin']);
    expect(await entries(personId, 'admin.removed')).toBe(0);
  });

  it('is not disabled as an admin when they no longer are one', async () => {
    const who = await admin();
    const personId = await taught();
    const app = racingApp(() => remove(who, personId));
    expect((await act(who, `/${personId}/disable`, undefined, app)).status).toBe(404);
    expect(await accountOf(personId)).toMatchObject({ status: 'active' });
    expect(await entries(personId, 'admin.disabled')).toBe(0);
  });

  it.each([
    ['removed', 404, (who: Admin, id: string) => remove(who, id)],
    ['disabled', 409, (who: Admin, id: string) => act(who, `/${id}/disable`)],
  ] as const)('gets no new slip when %s', async (_label, status, first) => {
    const who = await admin();
    const { personId } = await fx.account({ roles: ['teacher'] });
    expect((await act(who, `/${personId}/promote`)).status).toBe(200);
    const before = await accountOf(personId);
    const app = racingApp(() => first(who, personId));
    expect((await act(who, `/${personId}/reissue`, undefined, app)).status).toBe(status);
    expect((await accountOf(personId))?.hash).toBe(before?.hash);
    expect(await entries(personId, 'admin.reissued')).toBe(0);
  });

  it('is promoted once, by the first of two', async () => {
    const who = await admin();
    const { personId } = await fx.account({ roles: ['teacher'] });
    const app = racingApp(() => act(who, `/${personId}/promote`));
    expect(await answer(await act(who, `/${personId}/promote`, undefined, app))).toEqual({
      status: 409,
      code: 'stale_version',
    });
    expect(await entries(personId, 'admin.added')).toBe(1);
  });
});

it('an enrolment step left open does not outlive disabling and enabling', async () => {
  const who = await admin();
  const slip = await add(who);
  const step = await openEnrolment(slip, slip.temporaryPassword);
  await act(who, `/${slip.personId}/disable`);
  await act(who, `/${slip.personId}/enable`);
  const response = await send(fx.app, '/api/auth/mfa/enroll/totp', {
    method: 'POST',
    pendingToken: step,
  });
  expect(response.status).toBe(401);
});

describe('disabling, enabling and removing an admin', () => {
  it('disables and enables another admin, who keeps their factors and loses every session', async () => {
    const who = await admin();
    const target = await enrolledAdmin(fx);
    const { personId } = target.account;
    expect((await act(who, `/${personId}/disable`)).status).toBe(204);
    expect((await act(who, `/${personId}/disable`)).status).toBe(204);
    expect((await me(target.token)).status).toBe(401);
    expect((await fx.login(target.account.loginCode, PASSWORD)).status).toBe(401);
    expect((await act(who, `/${personId}/enable`)).status).toBe(204);
    expect((await fx.login(target.account.loginCode, PASSWORD)).status).toBe(202);
    expect(await countRows(fx.db, 'mfa_passkeys', personId)).toBe(1);
    expect((await actionsOf(personId)).slice(-2)).toEqual(['admin.disabled', 'admin.enabled']);
  });

  it('removes the role with every session, factor and code, and keeps the other roles', async () => {
    const who = await admin();
    const target = await enrolledAdmin(fx);
    const { personId, loginCode } = target.account;
    await fx.db.run(
      sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, 'teacher')`,
    );
    await fx.db.run(
      sql`UPDATE accounts SET must_change_password = 0 WHERE person_id = ${personId}`,
    );
    expect((await remove(who, personId)).status).toBe(204);
    expect(await rolesOf(personId)).toEqual(['teacher']);
    for (const table of [
      'sessions',
      'mfa_pending',
      'mfa_totp',
      'mfa_passkeys',
      'mfa_codes',
    ] as const) {
      expect(await countRows(fx.db, table, personId), table).toBe(0);
    }
    expect(await mfaStateOf(fx.db, personId)).toBeNull();
    const login = await fx.login(loginCode, PASSWORD);
    expect(await login.json()).toMatchObject({ activeRole: 'teacher', roles: ['teacher'] });
  });

  it('refuses to remove someone who is only an admin', async () => {
    const who = await admin();
    const { personId } = await admin();
    expect(await answer(await remove(who, personId))).toEqual({ status: 409, code: 'last_role' });
    expect(await rolesOf(personId)).toEqual(['admin']);
  });

  it('knows nobody in the caller, nor in someone who is not an admin', async () => {
    const who = await admin(['admin', 'teacher']);
    const { personId: teacher } = await fx.account({ roles: ['teacher'] });
    for (const id of [who.personId, teacher, randomId()]) {
      for (const response of [
        await act(who, `/${id}/disable`),
        await act(who, `/${id}/enable`),
        await act(who, `/${id}/reissue`),
        await remove(who, id),
      ]) {
        expect(await answer(response)).toEqual({ status: 404, code: 'not_found' });
      }
    }
    expect((await me(who.token)).status).toBe(200);
  });

  it.each([
    [
      'disabling',
      (a: Admin, b: Admin, app?: typeof fx.app) => act(a, `/${b.personId}/disable`, undefined, app),
    ],
    ['removing', (a: Admin, b: Admin, app?: typeof fx.app) => remove(a, b.personId, app)],
  ] as const)('lets only the first of two admins %s each other through', async (_label, run) => {
    const [one, two] = [await admin(['admin', 'teacher']), await admin(['admin', 'teacher'])];
    const response = await run(
      one,
      two,
      racingApp(() => run(two, one)),
    );
    expect((await answer(response)).status).toBe(401);
    expect(await accountOf(two.personId)).toMatchObject({ status: 'active' });
    expect(await rolesOf(two.personId)).toContain('admin');
    expect((await me(two.token)).status).toBe(200);
  });
});

it('every change asks for the password again', async () => {
  const who = await admin(['admin'], Date.now() - 6 * 60_000);
  const { personId } = await admin(['admin', 'teacher']);
  const { personId: teacher } = await fx.account({ roles: ['teacher'] });
  for (const response of [
    await act(who, '', newAdmin()),
    await act(who, `/${teacher}/promote`),
    await act(who, `/${personId}/reissue`),
    await act(who, `/${personId}/disable`),
    await act(who, `/${personId}/enable`),
    await remove(who, personId),
  ]) {
    expect(await answer(response)).toEqual({ status: 403, code: 'reauth_required' });
  }
});

it('the list says who is disabled, who is set up, and who can get a new slip', async () => {
  const who = await admin();
  const added = await add(who);
  const enrolled = await enrolledAdmin(fx);
  const { personId: disabled } = await admin();
  await act(who, `/${disabled}/disable`);
  const response = await send(fx.app, '/api/admin/admins/members', { token: who.token });
  const { admins } = (await response.json()) as { admins: { personId: string }[] };
  const row = (id: string) => admins.find(({ personId }) => personId === id);
  expect(row(who.personId)).toMatchObject({ self: true, reissuable: false });
  expect(row(added.personId)).toMatchObject({ secondFactor: false, reissuable: true });
  expect(row(enrolled.account.personId)).toMatchObject({ secondFactor: true, reissuable: false });
  expect(row(disabled)).toMatchObject({ status: 'disabled', reissuable: false });
});
