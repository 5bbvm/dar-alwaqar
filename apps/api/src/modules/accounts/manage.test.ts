// Managing people and accounts through the real routes (T1.3a), in workerd: what is created and shown
// once, who is out of reach, what every change records, and the races each guard exists for. A race is
// made certain, not likely: the other write runs right before the guarded batch. Synthetic data only.
import type { Role } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionsOf,
  sharedDb,
  TEST_ACCOUNTS,
} from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send, tokenFrom } from '../../testing/harness.ts';
import { TEMPORARY_PASSWORD_MS } from './model.ts';

const fx = createFixture();

/** An app whose next batch is preceded by `before`, once: the other request that got there first. */
function racing(): { readonly app: typeof fx.app; before: (() => Promise<unknown>) | null } {
  const state: { app: typeof fx.app; before: (() => Promise<unknown>) | null } = {
    app: fx.app,
    before: null,
  };
  const appDb: Database = {
    ...sharedDb,
    commit: async (statements) => {
      const { before } = state;
      state.before = null;
      await before?.();
      return sharedDb.commit(statements);
    },
  };
  state.app = createFixture(TEST_ACCOUNTS, [], { appDb }).app;
  return state;
}

async function admin(roles: readonly Role[] = ['admin'], reauthAt?: number | null) {
  const account = await fx.account({ roles: [...roles] });
  const token = await seedSession(fx.db, {
    personId: account.personId,
    role: 'admin',
    ...(reauthAt === undefined ? {} : { reauthAt }),
  });
  return { ...account, token };
}
type Admin = Awaited<ReturnType<typeof admin>>;

const post = (who: Admin, path: string, body?: unknown, app = fx.app) =>
  send(app, `/api/admin/accounts${path}`, {
    method: 'POST',
    token: who.token,
    ...(body === undefined ? {} : { body }),
  });
const role = (who: Admin, method: 'PUT' | 'DELETE', id: string, name: string, app = fx.app) =>
  send(app, `/api/admin/accounts/${id}/roles/${name}`, { method, token: who.token });
const rename = (who: Admin, id: string, body: unknown, app = fx.app) =>
  send(app, `/api/admin/people/${id}`, { method: 'PUT', token: who.token, body });

const newParent = (change: Record<string, unknown> = {}) => ({
  personId: randomId(),
  fullName: 'Synthetic Parent',
  gender: 'male',
  roles: ['parent'],
  ...change,
});
const Slip = z.strictObject({
  personId: z.string(),
  fullName: z.string(),
  loginCode: z.string().regex(/^\d{8}$/),
  temporaryPassword: z.string().regex(/^[a-hjkmnp-z2-9]{4}(-[a-hjkmnp-z2-9]{4}){2}$/),
  expiresAt: z.number(),
});
const slipOf = async (response: Response) => Slip.parse(await response.json());
const codeOf = async (response: Response) => ((await response.json()) as { code: string }).code;

const entriesOf = (personId: string) =>
  fx.db.all(
    sql`SELECT action, actor_id AS actorId, details FROM audit_log
        WHERE subject_id = ${personId} ORDER BY id`,
    z.object({ action: z.string(), actorId: z.string().nullable(), details: z.string() }),
  );
const accountOf = (personId: string) =>
  fx.db.first(
    sql`SELECT status, must_change_password AS mustChange, version, password_hash AS hash,
               temporary_password_expires_at AS expiresAt
        FROM accounts WHERE person_id = ${personId}`,
    z.object({
      status: z.string(),
      mustChange: z.number(),
      version: z.number(),
      hash: z.string(),
      expiresAt: z.number().nullable(),
    }),
  );
const rolesOf = async (personId: string) =>
  (
    await fx.db.all(
      sql`SELECT role FROM account_roles WHERE person_id = ${personId} ORDER BY role`,
      z.object({ role: z.string() }),
    )
  ).map((row) => row.role);
const nameOf = async (personId: string) =>
  (
    await fx.db.first(
      sql`SELECT full_name AS name FROM people WHERE id = ${personId}`,
      z.object({ name: z.string() }),
    )
  )?.name;
const endSession = (who: Admin) =>
  sharedDb.run(sql`DELETE FROM sessions WHERE person_id = ${who.personId}`);
const setRole = (personId: string, name: Role) =>
  sharedDb.run(sql`INSERT INTO account_roles (person_id, role) VALUES (${personId}, ${name})`);

describe('creating a person with an account', () => {
  it('answers with a slip that signs in once, owes a change and expires in 14 days', async () => {
    const who = await admin();
    const request = newParent({ fullName: '  Synthetic   Parent ', roles: ['parent', 'teacher'] });
    const before = Date.now();
    const response = await post(who, '', request);
    expect(response.status).toBe(201);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const slip = await slipOf(response);
    expect(slip).toMatchObject({ personId: request.personId, fullName: 'Synthetic Parent' });
    expect(slip.expiresAt).toBeGreaterThanOrEqual(before + TEMPORARY_PASSWORD_MS);
    expect(await rolesOf(request.personId)).toEqual(['parent', 'teacher']);
    expect(await accountOf(request.personId)).toMatchObject({
      status: 'active',
      mustChange: 1,
      expiresAt: slip.expiresAt,
    });
    expect(await entriesOf(request.personId)).toEqual([
      {
        action: 'account.created',
        actorId: who.personId,
        details: '{"roles":["parent","teacher"],"mustChangePassword":true}',
      },
    ]);
    const signedIn = await fx.login(slip.loginCode, slip.temporaryPassword);
    expect(signedIn.status).toBe(200);
    expect(await signedIn.json()).toMatchObject({ mustChangePassword: true });
    // The password is in the one answer only: not in the log lines, and not in the database.
    expect(fx.lines.join('\n')).not.toContain(slip.temporaryPassword);
    expect((await accountOf(request.personId))?.hash).not.toContain(slip.temporaryPassword);
  });

  it('refuses a repeated request before hashing, and never answers with a second slip', async () => {
    const who = await admin();
    const request = newParent();
    expect((await post(who, '', request)).status).toBe(201);
    const hashes = fx.spy.calls.hash;
    const again = await post(who, '', request);
    expect(again.status).toBe(409);
    expect(await codeOf(again)).toBe('already_exists');
    expect(fx.spy.calls.hash).toBe(hashes);
    expect(await entriesOf(request.personId)).toHaveLength(1);
  });

  it('creates one person when the same request arrives twice at once', async () => {
    const [who, race] = [await admin(), racing()];
    const request = newParent();
    race.before = () => post(who, '', request);
    const late = await post(who, '', request, race.app);
    expect(late.status).toBe(409);
    expect(await codeOf(late)).toBe('already_exists');
    expect(await entriesOf(request.personId)).toHaveLength(1);
  });

  it('creates nobody when the caller is signed out in the meantime', async () => {
    const [who, race] = [await admin(), racing()];
    const request = newParent();
    race.before = () => endSession(who);
    expect((await post(who, '', request, race.app)).status).toBe(401);
    expect(await accountOf(request.personId)).toBeNull();
    expect(await entriesOf(request.personId)).toEqual([]);
  });

  it.each([
    ['the admin role', { roles: ['admin'] }],
    ['the student role', { roles: ['student'] }],
    ['no role', { roles: [] }],
    ['a role twice', { roles: ['parent', 'parent'] }],
    ['an ID that is not random', { personId: 'me' }],
    ['no gender', { gender: undefined }],
    ['an unknown field', { status: 'active' }],
  ])('refuses %s', async (_label, change) => {
    const who = await admin();
    expect((await post(who, '', newParent(change))).status).toBe(400);
  });

  it.each([
    ['an empty name', '   '],
    ['a hidden direction mark', 'Synthetic\u202eParent'],
    ['a line break', 'Synthetic\nParent'],
  ])('refuses %s', async (_label, fullName) => {
    const who = await admin();
    const response = await post(who, '', newParent({ fullName }));
    expect(response.status).toBe(422);
    expect(await codeOf(response)).toBe('validation_failed');
  });
});

describe('resetting a password', () => {
  it('replaces the password, ends the sessions and lifts the delay, keeping the alert window', async () => {
    const who = await admin();
    const target = await fx.account({ roles: ['parent'] });
    await fx.signIn(target);
    for (let i = 0; i < 6; i += 1) {
      await fx.clearDelay(target.loginCode);
      await fx.login(target.loginCode, 'not the password');
    }
    const failures = (await fx.throttleRow(target.loginCode))?.window_failures;
    expect(failures).toBeGreaterThan(0);
    const response = await post(who, `/${target.personId}/reset-password`);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const slip = await slipOf(response);
    expect(slip).toMatchObject({ loginCode: target.loginCode, fullName: target.fullName });
    expect(await sessionsOf(fx.db, target.personId)).toEqual([]);
    expect(await fx.throttleRow(target.loginCode)).toMatchObject({
      consecutive_failures: 0,
      delay_until: 0,
      window_failures: failures,
    });
    expect((await fx.login(target.loginCode, slip.temporaryPassword)).status).toBe(200);
    expect((await fx.login(target.loginCode, PASSWORD)).status).toBe(401);
    expect(await entriesOf(target.personId)).toContainEqual({
      action: 'account.password_reset',
      actorId: who.personId,
      details: '{}',
    });
  });

  it('never reaches an admin account: another one, one with more roles, or the caller', async () => {
    const who = await admin();
    const peer = await admin(['admin', 'parent']);
    for (const target of [peer, who]) {
      const before = await accountOf(target.personId);
      const response = await post(who, `/${target.personId}/reset-password`);
      expect(response.status).toBe(404);
      expect(await accountOf(target.personId)).toEqual(before);
      expect(await entriesOf(target.personId)).toEqual([]);
    }
  });

  it('writes nothing when the target becomes an admin in the meantime', async () => {
    const [who, race] = [await admin(), racing()];
    const target = await fx.account({ roles: ['teacher'] });
    const before = await accountOf(target.personId);
    race.before = () => setRole(target.personId, 'admin');
    const response = await post(who, `/${target.personId}/reset-password`, undefined, race.app);
    expect(response.status).toBe(404);
    expect(await accountOf(target.personId)).toEqual(before);
    expect(await entriesOf(target.personId)).toEqual([]);
  });

  it('gives one slip when two admins reset at once: the second is refused', async () => {
    const [who, other, race] = [await admin(), await admin(), racing()];
    const target = await fx.account({ roles: ['parent'] });
    let first: Response | undefined;
    race.before = async () => {
      first = await post(other, `/${target.personId}/reset-password`);
    };
    const late = await post(who, `/${target.personId}/reset-password`, undefined, race.app);
    expect(late.status).toBe(409);
    expect(await codeOf(late)).toBe('stale_version');
    if (first === undefined) throw new Error('The first reset did not run.');
    const slip = await slipOf(first);
    expect((await fx.login(slip.loginCode, slip.temporaryPassword)).status).toBe(200);
    expect(await entriesOf(target.personId)).toHaveLength(1);
  });

  it.each(['reset-password', 'disable'])(
    'lets no sign-in with the old password survive a %s that got there first',
    async (action) => {
      const [who, race] = [await admin(), racing()];
      const target = await fx.account({ roles: ['parent'] });
      race.before = async () => {
        expect((await post(who, `/${target.personId}/${action}`)).ok).toBe(true);
      };
      const login = await send(race.app, '/api/auth/login', {
        body: { code: target.loginCode, password: PASSWORD },
      });
      // The password was right when it was checked, so sign-in answers "try again" and opens nothing.
      expect(login.status).toBe(503);
      expect(tokenFrom(login)).toBeFalsy();
      expect(await sessionsOf(fx.db, target.personId)).toEqual([]);
    },
  );
});

describe('disabling and enabling', () => {
  it('ends every session both times, records each once, and lets the person in again', async () => {
    const who = await admin();
    const target = await fx.account({ roles: ['teacher'] });
    const token = await fx.signIn(target);
    const disable = () => post(who, `/${target.personId}/disable`);
    expect((await disable()).status).toBe(204);
    expect((await disable()).status).toBe(204);
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(401);
    expect((await fx.login(target.loginCode, PASSWORD)).status).toBe(401);
    // A session that somehow exists while the account is disabled does not come alive again.
    await seedSession(fx.db, { personId: target.personId, role: 'teacher' });
    expect((await post(who, `/${target.personId}/enable`)).status).toBe(204);
    expect(await sessionsOf(fx.db, target.personId)).toEqual([]);
    expect((await fx.login(target.loginCode, PASSWORD)).status).toBe(200);
    expect((await entriesOf(target.personId)).map((entry) => entry.action)).toEqual([
      'account.disabled',
      'account.enabled',
    ]);
  });

  it('lets an admin reset a disabled account first, and enable it afterwards (D-131)', async () => {
    const who = await admin();
    const target = await fx.account({ roles: ['parent'] });
    expect((await post(who, `/${target.personId}/disable`)).status).toBe(204);
    const reset = await post(who, `/${target.personId}/reset-password`);
    expect(reset.status).toBe(200);
    const slip = await slipOf(reset);
    expect(await accountOf(target.personId)).toMatchObject({ status: 'disabled' });
    expect((await fx.login(slip.loginCode, slip.temporaryPassword)).status).toBe(401);
    expect((await post(who, `/${target.personId}/enable`)).status).toBe(204);
    expect((await fx.login(slip.loginCode, PASSWORD)).status).toBe(401);
    expect((await fx.login(slip.loginCode, slip.temporaryPassword)).status).toBe(200);
  });

  it('writes nothing when the caller is signed out in the meantime', async () => {
    const [who, race] = [await admin(), racing()];
    const target = await fx.account({ roles: ['teacher'] });
    race.before = () => endSession(who);
    const response = await post(who, `/${target.personId}/disable`, undefined, race.app);
    expect(response.status).toBe(401);
    expect(await accountOf(target.personId)).toMatchObject({ status: 'active', version: 1 });
    expect(await entriesOf(target.personId)).toEqual([]);
  });
});

describe('an account that becomes an admin in the meantime', () => {
  it('is not disabled', async () => {
    const [who, race] = [await admin(), racing()];
    const target = await fx.account({ roles: ['teacher'] });
    race.before = () => setRole(target.personId, 'admin');
    const response = await post(who, `/${target.personId}/disable`, undefined, race.app);
    expect(response.status).toBe(404);
    expect(await accountOf(target.personId)).toMatchObject({ status: 'active', version: 1 });
    expect(await entriesOf(target.personId)).toEqual([]);
  });

  it('is not renamed without a recent password', async () => {
    const [stale, race] = [await admin(['admin'], null), racing()];
    const target = await fx.account({ roles: ['teacher'], gender: 'female' });
    race.before = () => setRole(target.personId, 'admin');
    const change = { fullName: 'Synthetic Renamed', gender: 'female', version: 1 };
    const response = await rename(stale, target.personId, change, race.app);
    expect(response.status).toBe(403);
    expect(await codeOf(response)).toBe('reauth_required');
    expect(await nameOf(target.personId)).toBe(target.fullName);
    expect(await entriesOf(target.personId)).toEqual([]);
  });
});

describe('a caller signed out in the meantime', () => {
  it('changes no role and no name', async () => {
    const target = await fx.account({ roles: ['parent'], gender: 'female' });
    const change = { fullName: 'Synthetic Renamed', gender: 'female', version: 1 };
    for (const attempt of [
      (who: Admin, app: typeof fx.app) => role(who, 'PUT', target.personId, 'teacher', app),
      (who: Admin, app: typeof fx.app) => rename(who, target.personId, change, app),
    ]) {
      const [who, race] = [await admin(), racing()];
      race.before = () => endSession(who);
      expect((await attempt(who, race.app)).status).toBe(401);
    }
    expect(await rolesOf(target.personId)).toEqual(['parent']);
    expect(await nameOf(target.personId)).toBe(target.fullName);
    expect(await entriesOf(target.personId)).toEqual([]);
  });
});

describe('the teacher and parent roles', () => {
  it('are given and taken, each once, ending the sessions', async () => {
    const who = await admin();
    const target = await fx.account({ roles: ['parent'] });
    await fx.signIn(target);
    expect((await role(who, 'PUT', target.personId, 'teacher')).status).toBe(204);
    expect((await role(who, 'PUT', target.personId, 'teacher')).status).toBe(204);
    expect(await sessionsOf(fx.db, target.personId)).toEqual([]);
    expect(await rolesOf(target.personId)).toEqual(['parent', 'teacher']);
    expect((await role(who, 'DELETE', target.personId, 'parent')).status).toBe(204);
    expect((await role(who, 'DELETE', target.personId, 'parent')).status).toBe(204);
    expect(await rolesOf(target.personId)).toEqual(['teacher']);
    expect(
      (await entriesOf(target.personId)).map(({ action, details }) => [action, details]),
    ).toEqual([
      ['account.role_granted', '{"role":"teacher"}'],
      ['account.role_revoked', '{"role":"parent"}'],
    ]);
  });

  it('never leave an account without a role, also when two removals meet', async () => {
    const [who, race] = [await admin(), racing()];
    const target = await fx.account({ roles: ['parent', 'teacher'] });
    race.before = () => role(who, 'DELETE', target.personId, 'teacher');
    const late = await role(who, 'DELETE', target.personId, 'parent', race.app);
    expect(late.status).toBe(409);
    expect(await codeOf(late)).toBe('last_role');
    expect(await rolesOf(target.personId)).toEqual(['parent']);
    expect(await entriesOf(target.personId)).toHaveLength(1);
  });

  it.each(['admin', 'student'])('never include %s', async (name) => {
    const who = await admin();
    const target = await fx.account({ roles: ['parent'] });
    for (const method of ['PUT', 'DELETE'] as const) {
      expect((await role(who, method, target.personId, name)).status).toBe(400);
    }
    expect(await rolesOf(target.personId)).toEqual(['parent']);
  });

  it('are told to every admin when the account is an admin, also if it became one just now', async () => {
    const [who, race] = [await admin(), racing()];
    const peer = await admin();
    expect((await role(who, 'PUT', peer.personId, 'teacher')).status).toBe(204);
    expect(await entriesOf(peer.personId)).toEqual([
      {
        action: 'admin.roles_changed',
        actorId: who.personId,
        details: '{"change":"granted","role":"teacher"}',
      },
    ]);
    const target = await fx.account({ roles: ['parent'] });
    race.before = () => setRole(target.personId, 'admin');
    expect((await role(who, 'PUT', target.personId, 'teacher', race.app)).status).toBe(204);
    expect((await entriesOf(target.personId)).map((entry) => entry.action)).toEqual([
      'admin.roles_changed',
    ]);
  });
});

describe("correcting a person's name or gender", () => {
  it('saves from the version read, records the fields and no value, and refuses an old version', async () => {
    const who = await admin();
    const target = await fx.account({ roles: ['parent'], gender: 'female' });
    const change = { fullName: 'Synthetic Renamed', gender: 'male', version: 1 };
    const saved = await rename(who, target.personId, change);
    expect(saved.status).toBe(200);
    expect(await saved.json()).toEqual({ ...change, version: 2 });
    const same = await rename(who, target.personId, { ...change, version: 2 });
    expect(await same.json()).toEqual({ ...change, version: 2 });
    const late = await rename(who, target.personId, { ...change, fullName: 'Synthetic Late' });
    expect(late.status).toBe(409);
    expect(await codeOf(late)).toBe('stale_version');
    expect(await entriesOf(target.personId)).toEqual([
      {
        action: 'person.updated',
        actorId: who.personId,
        details: '{"fields":["fullName","gender"]}',
      },
    ]);
  });

  it('keeps the first of two corrections made at once', async () => {
    const [who, race] = [await admin(), racing()];
    const target = await fx.account({ roles: ['parent'], gender: 'female' });
    const change = { fullName: 'Synthetic First', gender: 'female', version: 1 };
    race.before = () => rename(who, target.personId, change);
    const late = { ...change, fullName: 'Synthetic Second' };
    expect((await rename(who, target.personId, late, race.app)).status).toBe(409);
    expect(await entriesOf(target.personId)).toHaveLength(1);
  });

  it("asks for the password again before an admin's name, tells every admin, and keeps the gender", async () => {
    const stale = await admin(['admin'], null);
    const who = await admin();
    const peer = await fx.account({ roles: ['admin'], gender: 'female' });
    const change = { fullName: 'Synthetic Admin', gender: 'female', version: 1 };
    const refused = await rename(stale, peer.personId, change);
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('reauth_required');
    expect((await rename(who, peer.personId, { ...change, gender: 'male' })).status).toBe(403);
    expect((await rename(who, peer.personId, change)).status).toBe(200);
    expect((await entriesOf(peer.personId)).map((entry) => entry.action)).toEqual([
      'admin.renamed',
    ]);
    // The same admin session may still correct a parent's name without it.
    const parent = await fx.account({ roles: ['parent'], gender: 'female' });
    expect((await rename(stale, parent.personId, change)).status).toBe(200);
  });
});
