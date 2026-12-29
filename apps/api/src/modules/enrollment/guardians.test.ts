// Who is whose parent, through the real routes (T1.3b), in workerd: a wrong or outdated link would show a
// child's record to a stranger, so each condition is tested on its own and as a race. A race is made
// certain, not likely: the other write runs right before the guarded batch. Synthetic data only.
import type { Role } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { erasureService, realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { createEnrollmentRepository } from './repository.ts';

const fx = createFixture();

async function admin(reauthAt?: number | null) {
  const { personId } = await fx.account({ roles: ['admin'] });
  const token = await seedSession(fx.db, {
    personId,
    role: 'admin',
    ...(reauthAt === undefined ? {} : { reauthAt }),
  });
  return { personId, token };
}
type Admin = Awaited<ReturnType<typeof admin>>;

const parent = async (roles: readonly Role[] = ['parent'], status?: 'disabled') =>
  (await fx.account({ roles: [...roles], ...(status === undefined ? {} : { status }) })).personId;

async function student(): Promise<string> {
  const id = randomId();
  await fx.db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, 'Synthetic Child', 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
  ]);
  return id;
}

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

const link = (who: Admin, child: string, guardian: string, app = fx.app) =>
  send(app, `/api/admin/students/${child}/guardians/${guardian}`, {
    method: 'PUT',
    token: who.token,
  });
const unlink = (who: Admin, child: string, guardian: string, app = fx.app) =>
  send(app, `/api/admin/students/${child}/guardians/${guardian}`, {
    method: 'DELETE',
    token: who.token,
  });
const create = (who: Admin, guardianIds: readonly string[], app = fx.app, personId = randomId()) =>
  send(app, '/api/admin/students', {
    method: 'POST',
    token: who.token,
    body: { personId, fullName: 'Synthetic Child', gender: 'male', guardianIds },
  });
const revokeParent = (who: Admin, id: string, app = fx.app) =>
  send(app, `/api/admin/accounts/${id}/roles/parent`, { method: 'DELETE', token: who.token });

const codeOf = async (response: Response) => ({
  status: response.status,
  code: ((await response.json()) as { code: string }).code,
});
const guardiansOf = async (child: string) =>
  (await createEnrollmentRepository(fx.db).linksOf([child])).map(({ guardianId }) => guardianId);
const entriesOf = (child: string) =>
  fx.db.all(
    sql`SELECT action, actor_id AS actorId, details FROM audit_log
        WHERE subject_id = ${child} ORDER BY id`,
    z.object({ action: z.string(), actorId: z.string().nullable(), details: z.string() }),
  );
const exists = async (id: string) =>
  (await fx.db.first(sql`SELECT id FROM people WHERE id = ${id}`, z.object({ id: z.string() }))) !==
  null;

const signOut = (who: Admin) =>
  sharedDb.run(sql`DELETE FROM sessions WHERE person_id = ${who.personId}`);
const disable = (id: string) =>
  sharedDb.run(sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${id}`);
const dropRole = (id: string) =>
  sharedDb.run(sql`DELETE FROM account_roles WHERE person_id = ${id} AND role = 'parent'`);
const erase = (id: string, actorId: string) =>
  erasureService(realParticipants).run({ personId: id, mode: 'anonymise', actorId });

describe('linking a parent to an existing student', () => {
  it('stores the link once and records both IDs, however often it is asked', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    expect((await link(who, child, guardian)).status).toBe(204);
    expect((await link(who, child, guardian)).status).toBe(204);
    expect(await guardiansOf(child)).toEqual([guardian]);
    expect(await entriesOf(child)).toEqual([
      {
        action: 'guardian.linked',
        actorId: who.personId,
        details: JSON.stringify({ guardianId: guardian }),
      },
    ]);
  });

  it('asks for the password again, to link and to unlink', async () => {
    const [who, child, guardian] = [await admin(null), await student(), await parent()];
    for (const answer of [await link(who, child, guardian), await unlink(who, child, guardian)]) {
      expect(await codeOf(answer)).toEqual({ status: 403, code: 'reauth_required' });
    }
    expect(await guardiansOf(child)).toEqual([]);
  });

  it.each([
    ['a teacher', () => parent(['teacher'])],
    ['a disabled parent', () => parent(['parent'], 'disabled')],
    ['another student', () => student()],
    ['nobody', async () => randomId()],
  ])('refuses %s as the parent', async (_label, someone) => {
    const [who, child, guardian] = [await admin(), await student(), await someone()];
    expect(await codeOf(await link(who, child, guardian))).toEqual({
      status: 409,
      code: 'guardian_unavailable',
    });
    expect(await guardiansOf(child)).toEqual([]);
    expect(await entriesOf(child)).toEqual([]);
  });

  it('knows no student in an erased one, nor in someone with an account', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    await erase(child, who.personId);
    for (const id of [child, await parent()]) {
      expect(await codeOf(await link(who, id, guardian))).toEqual({
        status: 404,
        code: 'not_found',
      });
      expect(await guardiansOf(id)).toEqual([]);
    }
  });

  it.each([
    ['the parent is disabled', (_: Admin, __: string, g: string) => disable(g), 409],
    ['the parent loses the role', (_: Admin, __: string, g: string) => dropRole(g), 409],
    ['the student is erased', (who: Admin, c: string) => erase(c, who.personId), 404],
    ['the admin is signed out', (who: Admin) => signOut(who), 401],
  ] as const)('links nobody when %s right before', async (_label, before, status) => {
    const [who, child] = [await admin(), await student()];
    const guardian = await parent(['parent', 'teacher']);
    const app = racingApp(() => before(who, child, guardian));
    expect((await link(who, child, guardian, app)).status).toBe(status);
    expect(await guardiansOf(child)).toEqual([]);
    expect((await entriesOf(child)).map(({ action }) => action)).not.toContain('guardian.linked');
  });

  it('is content when the same link was made right before', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    const app = racingApp(() => link(who, child, guardian));
    expect((await link(who, child, guardian, app)).status).toBe(204);
    expect(await entriesOf(child)).toHaveLength(1);
  });
});

describe('unlinking', () => {
  it('removes that link only, and records it once', async () => {
    const who = await admin();
    const [child, sibling, guardian, second] = [
      await student(),
      await student(),
      await parent(),
      await parent(),
    ];
    for (const [c, g] of [
      [child, guardian],
      [child, second],
      [sibling, guardian],
    ] as const) {
      await link(who, c, g);
    }
    expect((await unlink(who, child, guardian)).status).toBe(204);
    expect((await unlink(who, child, guardian)).status).toBe(204);
    expect(await guardiansOf(child)).toEqual([second]);
    expect(await guardiansOf(sibling)).toEqual([guardian]);
    expect((await entriesOf(child)).slice(2)).toEqual([
      {
        action: 'guardian.unlinked',
        actorId: who.personId,
        details: JSON.stringify({ guardianId: guardian }),
      },
    ]);
  });

  it('works for a parent whose account was disabled', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    await link(who, child, guardian);
    await disable(guardian);
    expect((await unlink(who, child, guardian)).status).toBe(204);
    expect(await guardiansOf(child)).toEqual([]);
  });

  it('removes a link left on an erased child, and then knows no such student', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    await erase(child, who.personId);
    // As an older version of the app leaves it: one that does not know the links.
    await fx.db.run(sql`INSERT INTO guardianships (student_id, guardian_id, created_at)
                        VALUES (${child}, ${guardian}, 1)`);
    expect((await link(who, child, guardian)).status).toBe(404);
    expect((await unlink(who, child, guardian)).status).toBe(204);
    expect(await guardiansOf(child)).toEqual([]);
    expect((await unlink(who, child, guardian)).status).toBe(404);
  });

  it('is content when the same link was removed right before, and records it once', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    await link(who, child, guardian);
    const app = racingApp(() => unlink(who, child, guardian));
    expect((await unlink(who, child, guardian, app)).status).toBe(204);
    expect((await entriesOf(child)).map(({ action }) => action)).toEqual([
      'guardian.linked',
      'guardian.unlinked',
    ]);
  });

  it('changes nothing for an admin signed out right before', async () => {
    const [who, child, guardian] = [await admin(), await student(), await parent()];
    await link(who, child, guardian);
    const app = racingApp(() => signOut(who));
    expect((await unlink(who, child, guardian, app)).status).toBe(401);
    expect(await guardiansOf(child)).toEqual([guardian]);
  });
});

describe('a new student with parents', () => {
  it('is linked in the same step, each link with its own entry', async () => {
    const who = await admin();
    const guardians = [await parent(), await parent(['teacher', 'parent'])];
    const id = randomId();
    expect((await create(who, guardians, fx.app, id)).status).toBe(201);
    expect((await guardiansOf(id)).toSorted()).toEqual(guardians.toSorted());
    expect(await entriesOf(id)).toEqual([
      { action: 'student.created', actorId: who.personId, details: '{}' },
      ...guardians.map((guardianId) => ({
        action: 'guardian.linked',
        actorId: who.personId,
        details: JSON.stringify({ guardianId }),
      })),
    ]);
  });

  it('is refused when repeated, and keeps the first parents', async () => {
    const [who, first, other, id] = [await admin(), await parent(), await parent(), randomId()];
    await create(who, [first], fx.app, id);
    expect(await codeOf(await create(who, [first, other], fx.app, id))).toEqual({
      status: 409,
      code: 'already_exists',
    });
    expect(await guardiansOf(id)).toEqual([first]);
  });

  it('is not created at all when one of the parents is not an active parent', async () => {
    const [who, good] = [await admin(), await parent()];
    for (const bad of [await parent(['teacher']), await parent(['parent'], 'disabled')]) {
      const id = randomId();
      expect(await codeOf(await create(who, [good, bad], fx.app, id))).toEqual({
        status: 409,
        code: 'guardian_unavailable',
      });
      expect(await exists(id)).toBe(false);
      expect(await entriesOf(id)).toEqual([]);
    }
  });

  it.each([
    ['a parent is disabled', (_: Admin, g: string) => disable(g), 409],
    ['the admin is signed out', (who: Admin) => signOut(who), 401],
  ] as const)('is not created when %s right before', async (_label, before, status) => {
    const [who, guardian, id] = [await admin(), await parent(), randomId()];
    const app = racingApp(() => before(who, guardian));
    expect((await create(who, [guardian], app, id)).status).toBe(status);
    expect(await exists(id)).toBe(false);
  });

  it('takes at most four parents, each once', async () => {
    const [who, one] = [await admin(), await parent()];
    for (const list of [[one, one], Array.from({ length: 5 }, randomId), ['x']]) {
      expect((await create(who, list)).status).toBe(400);
    }
  });
});

describe('the parent role', () => {
  it('stays while the person is linked to a child, an admin’s too', async () => {
    const who = await admin();
    for (const roles of [
      ['parent', 'teacher'],
      ['parent', 'admin'],
    ] as const) {
      const [child, guardian] = [await student(), await parent(roles)];
      await link(who, child, guardian);
      expect(await codeOf(await revokeParent(who, guardian))).toEqual({
        status: 409,
        code: 'role_in_use',
      });
      await unlink(who, child, guardian);
      expect((await revokeParent(who, guardian)).status).toBe(204);
    }
  });

  it('stays when a child is linked right before it is taken', async () => {
    const [who, child] = [await admin(), await student()];
    const guardian = await parent(['parent', 'teacher']);
    const app = racingApp(() => link(who, child, guardian));
    expect(await codeOf(await revokeParent(who, guardian, app))).toEqual({
      status: 409,
      code: 'role_in_use',
    });
    expect(await guardiansOf(child)).toEqual([guardian]);
  });

  it('does not hold back the teacher role', async () => {
    const [who, child] = [await admin(), await student()];
    const guardian = await parent(['parent', 'teacher']);
    await link(who, child, guardian);
    const answer = await send(fx.app, `/api/admin/accounts/${guardian}/roles/teacher`, {
      method: 'DELETE',
      token: who.token,
    });
    expect(answer.status).toBe(204);
  });
});

describe('erasing (D-119)', () => {
  it.each(['anonymise', 'hard_delete'] as const)(
    '%s removes every link of the person and nobody else’s',
    async (mode) => {
      const who = await admin();
      const [child, sibling, guardian, second] = [
        await student(),
        await student(),
        await parent(),
        await parent(),
      ];
      for (const [c, g] of [
        [child, guardian],
        [child, second],
        [sibling, guardian],
        [sibling, second],
      ] as const) {
        await link(who, c, g);
      }
      const { run } = erasureService(realParticipants);
      await run({ personId: child, mode, actorId: who.personId });
      expect(await guardiansOf(child)).toEqual([]);
      await run({ personId: guardian, mode, actorId: who.personId });
      expect(await guardiansOf(sibling)).toEqual([second]);
    },
  );
});

it('finds a child’s parents and a parent’s children by index', async () => {
  const issued: SqlStatement[] = [];
  const db: Database = {
    ...sharedDb,
    all: (statement, row) => {
      issued.push(statement);
      return sharedDb.all(statement, row);
    },
  };
  await createEnrollmentRepository(db).linksOf([randomId()]);
  const [statement] = issued;
  if (statement === undefined) throw new Error('No statement was issued.');
  const plan = await sharedDb.all(
    sql`EXPLAIN QUERY PLAN ${statement}`,
    z.object({ detail: z.string() }),
  );
  const text = plan.map(({ detail }) => detail).join(' | ');
  expect(text).toContain('guardianships_guardian');
  expect(text).not.toMatch(/SCAN guardianships/);
});
