// Taking access away again after a restore (T2.0b, D-131): each change, its order, the last admin, and the
// states a restore can leave behind. The database is workerd's own.
import { env } from 'cloudflare:workers';
import { type Role, startTrace } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { randomId } from '../../platform/crypto/tokens.ts';
import { newTraceId } from '../../platform/http/request-context.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { sharedDb as db } from '../../testing/accounts-fixture.workerd.ts';
import { testConfig } from '../../testing/deps.ts';
import { type SeedOptions, seedAccount, seedSession } from '../../testing/harness.ts';
import { createAccessRequestsJob } from './index.ts';
import type { AccessAction } from './model.ts';

const d1 = env.DB;
const NOW = Date.now();
const run = (
  options: { mode?: 'open' | 'closed'; now?: number; perRun?: number; db?: typeof db } = {},
) => {
  const trace = startTrace('cron', newTraceId());
  const scope = { trace, logger: createLogger({ minLevel: 'info', trace, sink: () => {} }) };
  return createAccessRequestsJob(
    { db: options.db ?? db, config: testConfig({ serviceMode: options.mode ?? 'closed' }) },
    options.perRun === undefined ? {} : { perRun: options.perRun },
  ).run(scope, options.now ?? NOW);
};
/** The database, with something else happening once between a change's reading and its write. */
const dbWhere = (happens: () => Promise<unknown>): typeof db => {
  let happened = false;
  return {
    ...db,
    commit: async (statements) => {
      if (!happened && statements.some(({ text }) => text.includes('INSERT INTO audit_log'))) {
        happened = true;
        await happens();
      }
      return db.commit(statements);
    },
  };
};
const person = async (roles: readonly Role[], options: Partial<SeedOptions> = {}) =>
  (await seedAccount(db, { passwordHash: 'unused', roles, ...options })).personId;

async function ask(
  action: AccessAction | 'unknown',
  personId: string,
  {
    otherId = null,
    role = null,
    at = NOW,
  }: { otherId?: string | null; role?: string | null; at?: number } = {},
): Promise<string> {
  const id = randomId();
  await d1
    .prepare(
      `INSERT INTO access_requests (id, action, person_id, other_id, role, state, requested_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`,
    )
    .bind(id, action, personId, otherId, role, at)
    .run();
  return id;
}
const stateOf = (id: string) =>
  d1.prepare('SELECT state FROM access_requests WHERE id = ?').bind(id).first('state');
const account = (id: string) =>
  d1
    .prepare(
      `SELECT status, must_change_password AS mustChange, temporary_password_expires_at AS expiresAt
       FROM accounts WHERE person_id = ?`,
    )
    .bind(id)
    .first();
const rolesOf = async (id: string) =>
  (
    await d1
      .prepare('SELECT role FROM account_roles WHERE person_id = ? ORDER BY role')
      .bind(id)
      .all<{ role: string }>()
  ).results.map(({ role }) => role);
const entriesOf = async (request: string) =>
  (
    await d1
      .prepare(
        'SELECT action, actor_id AS actor, subject_id AS subject, details FROM audit_log WHERE request_id = ? ORDER BY id',
      )
      .bind(request)
      .all()
  ).results;
const count = (table: string) =>
  d1.prepare(`SELECT count(*) AS n FROM ${table}`).first<number>('n');

async function link(guardianId: string): Promise<string> {
  const studentId = await person(['student']);
  await d1.batch([
    d1.prepare('INSERT INTO students (person_id, created_at) VALUES (?, 1)').bind(studentId),
    d1
      .prepare('INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (?, ?, 1)')
      .bind(studentId, guardianId),
  ]);
  return studentId;
}
async function teach(teacherId: string): Promise<string> {
  const sectionId = randomId();
  await d1.batch([
    d1
      .prepare(
        `INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
         VALUES (?, ?, 'male', 'active', 1, 1, 1)`,
      )
      .bind(sectionId, `Synthetic ${sectionId}`),
    d1
      .prepare('INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (?, ?, 1)')
      .bind(sectionId, teacherId),
  ]);
  return sectionId;
}

beforeEach(async () => {
  await d1.batch(
    [
      'access_requests',
      'guardianships',
      'section_teachers',
      'students',
      'sessions',
      'account_roles',
      'accounts',
    ].map((table) => d1.prepare(`DELETE FROM ${table}`)),
  );
});

describe('taking access away again', () => {
  it('removes a parent’s link and a teacher, each with an entry by the system', async () => {
    const [parent, teacher] = [await person(['parent']), await person(['teacher'])];
    const [student, section] = [await link(parent), await teach(teacher)];
    const kept = await link(parent);
    const unlink = await ask('unlink_guardian', parent, { otherId: student });
    const remove = await ask('remove_teacher', teacher, { otherId: section });
    await run();
    expect([await stateOf(unlink), await stateOf(remove)]).toEqual(['done', 'done']);
    const links = await d1.prepare('SELECT student_id AS id FROM guardianships').all();
    expect(links.results).toEqual([{ id: kept }]);
    expect(await count('section_teachers')).toBe(0);
    expect(await entriesOf(unlink)).toEqual([
      {
        action: 'guardian.unlinked',
        actor: null,
        subject: student,
        details: JSON.stringify({ guardianId: parent }),
      },
    ]);
    expect(await entriesOf(remove)).toEqual([
      {
        action: 'section.teacher_removed',
        actor: null,
        subject: section,
        details: JSON.stringify({ teacherId: teacher }),
      },
    ]);
  });

  it('takes a role after the links that need it, whatever the order of the list', async () => {
    const both = await person(['parent', 'teacher']);
    const role = await ask('revoke_role', both, { role: 'parent' });
    const unlink = await ask('unlink_guardian', both, { otherId: await link(both) });
    await run();
    expect([await stateOf(role), await stateOf(unlink)]).toEqual(['done', 'done']);
    expect(await rolesOf(both)).toEqual(['teacher']);
    expect(await entriesOf(role)).toMatchObject([{ action: 'account.role_revoked' }]);
  });

  it('leaves a role in use, and says so', async () => {
    const both = await person(['parent', 'teacher']);
    await teach(both);
    const request = await ask('revoke_role', both, { role: 'teacher' });
    await run();
    expect(await stateOf(request)).toBe('in_use');
    expect(await rolesOf(both)).toEqual(['parent', 'teacher']);
  });

  it('disables an account whose only role was taken away', async () => {
    const parent = await person(['parent']);
    const request = await ask('revoke_role', parent, { role: 'parent' });
    await run();
    expect(await stateOf(request)).toBe('done');
    expect(await account(parent)).toMatchObject({ status: 'disabled' });
    expect(await entriesOf(request)).toMatchObject([{ action: 'account.disabled' }]);
  });

  it('refuses an old password and disables the account; enabling it alone opens nothing', async () => {
    const parent = await person(['parent']);
    const request = await ask('refuse_password', parent);
    await run();
    expect(await stateOf(request)).toBe('done');
    expect(await account(parent)).toEqual({ status: 'disabled', mustChange: 1, expiresAt: NOW });
    expect((await entriesOf(request)).map(({ action }) => action)).toEqual([
      'account.password_reset',
      'account.disabled',
    ]);
    const again = await ask('refuse_password', parent);
    await run({ now: NOW + 1 });
    expect(await stateOf(again)).toBe('unchanged');
  });

  it('refuses the password of an account that is disabled already', async () => {
    const parent = await person(['parent'], { status: 'disabled' });
    const request = await ask('refuse_password', parent);
    await run();
    expect(await account(parent)).toMatchObject({ mustChange: 1, expiresAt: NOW });
    expect(await entriesOf(request)).toMatchObject([{ action: 'account.password_reset' }]);
  });

  it('refuses the password of someone who was only an admin, whose account keeps that role', async () => {
    await person(['admin']);
    const [goes, off] = [await person(['admin']), await person(['admin'], { status: 'disabled' })];
    const removed = await ask('revoke_role', goes, { role: 'admin' });
    const requests = [await ask('refuse_password', goes), await ask('refuse_password', off)];
    await run();
    expect(await stateOf(removed)).toBe('done');
    expect(await Promise.all(requests.map(stateOf))).toEqual(['done', 'done']);
    for (const id of [goes, off]) {
      expect(await account(id)).toEqual({ status: 'disabled', mustChange: 1, expiresAt: NOW });
      expect(await rolesOf(id)).toEqual(['admin']);
    }
  });

  it('leaves an admin’s password, but not that of someone who is no admin any more', async () => {
    const [stays, goes] = [await person(['admin']), await person(['admin', 'parent'])];
    const kept = await ask('refuse_password', stays);
    const refused = await ask('refuse_password', goes);
    const removed = await ask('revoke_role', goes, { role: 'admin' });
    await run();
    expect([await stateOf(kept), await stateOf(refused), await stateOf(removed)]).toEqual([
      'admin_password',
      'done',
      'done',
    ]);
    expect(await account(stays)).toMatchObject({ status: 'active', mustChange: 0 });
    expect(await account(goes)).toMatchObject({ status: 'disabled', mustChange: 1 });
    expect(await entriesOf(removed)).toMatchObject([{ action: 'admin.removed', details: '{}' }]);
  });

  it('records another role of an admin as an admin’s change', async () => {
    const admin = await person(['admin', 'parent']);
    const request = await ask('revoke_role', admin, { role: 'parent' });
    await run();
    expect(await entriesOf(request)).toMatchObject([
      { action: 'admin.roles_changed', details: '{"change":"revoked","role":"parent"}' },
    ]);
  });

  it('never takes the last active admin, also when every admin is on the list', async () => {
    const [first, second] = [await person(['admin', 'parent']), await person(['admin'])];
    await person(['admin'], { status: 'disabled' });
    const requests = [
      await ask('revoke_role', first, { role: 'admin' }),
      await ask('disable_account', second),
    ];
    await run();
    expect(await Promise.all(requests.map(stateOf))).toEqual(['done', 'last_admin']);
    expect(await account(second)).toMatchObject({ status: 'active' });
    const last = await ask('revoke_role', second, { role: 'admin' });
    await run();
    expect(await stateOf(last)).toBe('last_admin');
  });

  it('keeps the last admin’s role when they hold another one too', async () => {
    const only = await person(['admin', 'parent']);
    const request = await ask('revoke_role', only, { role: 'admin' });
    await run();
    expect(await stateOf(request)).toBe('last_admin');
    expect(await rolesOf(only)).toEqual(['admin', 'parent']);
  });

  it.each([
    ['disable_account', null],
    ['revoke_role', 'admin'],
  ] as const)('keeps an admin who becomes the last one during %s', async (action, role) => {
    const [stays, leaves] = [await person(['admin', 'parent']), await person(['admin'])];
    const request = await ask(action, stays, { role });
    await run({
      db: dbWhere(() =>
        d1
          .prepare("UPDATE accounts SET status = 'disabled' WHERE person_id = ?")
          .bind(leaves)
          .run(),
      ),
    });
    expect(await stateOf(request)).toBe('last_admin');
    expect(await account(stays)).toMatchObject({ status: 'active' });
    expect(await rolesOf(stays)).toEqual(['admin', 'parent']);
  });

  it('ends the sessions of everyone whose account it changes', async () => {
    const people = [await person(['parent']), await person(['parent', 'teacher'])] as const;
    for (const personId of people) await seedSession(db, { personId, role: 'parent' });
    await ask('disable_account', people[0]);
    await ask('revoke_role', people[1], { role: 'teacher' });
    await run();
    expect(await count('sessions')).toBe(0);
  });

  it('skips people and links the copy does not hold', async () => {
    const requests = [
      await ask('unlink_guardian', randomId(), { otherId: randomId() }),
      await ask('remove_teacher', randomId(), { otherId: randomId() }),
      await ask('revoke_role', randomId(), { role: 'admin' }),
      await ask('disable_account', randomId()),
      await ask('refuse_password', randomId()),
    ];
    const before = await count('audit_log');
    await run();
    expect(new Set(await Promise.all(requests.map(stateOf)))).toEqual(new Set(['unchanged']));
    expect(await count('audit_log')).toBe(before);
  });
});

describe('the list', () => {
  it('changes nothing while the service is open', async () => {
    const parent = await person(['parent']);
    const request = await ask('disable_account', parent);
    await run({ mode: 'open' });
    expect(await stateOf(request)).toBe('service_open');
    expect(await account(parent)).toMatchObject({ status: 'active' });
  });

  it('gives up an old list, and deletes a finished one after a day', async () => {
    const parent = await person(['parent']);
    const request = await ask('disable_account', parent, { at: NOW - 60 * 60_000 });
    await run();
    expect(await stateOf(request)).toBe('expired');
    expect(await account(parent)).toMatchObject({ status: 'active' });
    await run({ now: NOW + 24 * 60 * 60_000 });
    expect(await stateOf(request)).toBe('expired');
    await run({ now: NOW + 24 * 60 * 60_000 + 1 });
    expect(await stateOf(request)).toBeNull();
  });

  it('refuses a change it does not know, and carries out the others', async () => {
    const parent = await person(['parent']);
    const unknown = await ask('unknown', parent);
    const noRole = await ask('revoke_role', parent, { role: 'student' });
    const known = await ask('disable_account', parent);
    await run();
    expect(await Promise.all([unknown, noRole, known].map(stateOf))).toEqual([
      'malformed',
      'malformed',
      'done',
    ]);
  });

  it('goes on in the next run, and never starts a kind before the one before it is finished', async () => {
    const both = await person(['parent', 'teacher']);
    const links = [
      await ask('unlink_guardian', both, { otherId: await link(both) }),
      await ask('unlink_guardian', both, { otherId: await link(both) }),
    ];
    const roles = [
      await ask('revoke_role', both, { role: 'parent' }),
      await ask('revoke_role', await person(['parent', 'teacher']), { role: 'parent' }),
    ];
    const states = async () => [
      (await Promise.all(links.map(stateOf))).sort(),
      (await Promise.all(roles.map(stateOf))).sort(),
    ];
    await run({ perRun: 1 });
    expect(await states()).toEqual([
      ['done', 'pending'],
      ['pending', 'pending'],
    ]);
    await run({ perRun: 1 });
    expect(await states()).toEqual([
      ['done', 'done'],
      ['pending', 'pending'],
    ]);
    await run({ perRun: 1 });
    await run({ perRun: 1 });
    expect(await states()).toEqual([
      ['done', 'done'],
      ['done', 'done'],
    ]);
  });

  it('stops before the next kind when a change fails, and finishes it later', async () => {
    const parent = await person(['parent', 'teacher']);
    const student = await link(parent);
    const unlink = await ask('unlink_guardian', parent, { otherId: student });
    const password = await ask('refuse_password', parent);
    await d1
      .prepare(
        `CREATE TRIGGER test_block BEFORE DELETE ON guardianships BEGIN SELECT RAISE(ABORT, 'blocked'); END`,
      )
      .run();
    try {
      await expect(run()).rejects.toThrow('blocked');
    } finally {
      await d1.prepare('DROP TRIGGER test_block').run();
    }
    expect([await stateOf(unlink), await stateOf(password)]).toEqual(['pending', 'pending']);
    await run();
    expect([await stateOf(unlink), await stateOf(password)]).toEqual(['done', 'done']);
  });
});
