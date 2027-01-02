// The inbox through the real routes (T3.1, D-139), in workerd: which change tells whom, that it commits with the
// change or not at all, and who reads and marks it. A race is made certain, not likely: the other write runs right
// before the guarded batch. The clock is fixed. Synthetic data only.
import { centerTime } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import type { RequestScope } from '../../platform/http/types.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { unlinkAgain } from '../enrollment/index.ts';
import { INBOX_PAGE_SIZE, InboxSchema, InboxSeenSchema } from './model.ts';
import { EVALUATION_DELAY_MS } from './service/announce.ts';
import { createNotificationsCleanup, KEPT_MS } from './service/cleanup.ts';

const fx = createFixture();
const { db } = fx;
/** A Monday. The class is at 16:00 to 17:30, and it is 16:20. */
const TODAY = '2027-01-04';
const [START, END] = [960, 1050];
const NOW = centerTime(TODAY, START + 20);

let teacher = '';
let token = '';
let adminId = '';
let admin = '';
let sectionId = '';
/** Two children of the section, each with their own parent. */
let child = '';
let other = '';
let parentId = '';
let parent = '';
let otherParentId = '';
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  await db.commit([sql`DELETE FROM notifications`]);
  teacher = (await fx.account({ roles: ['teacher'] })).personId;
  token = await seedSession(db, { personId: teacher, role: 'teacher' });
  adminId = (await fx.account({ roles: ['admin'] })).personId;
  admin = await seedSession(db, { personId: adminId, role: 'admin' });
  sectionId = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${sectionId}, ${`Synthetic ${sectionId}`}, 'male', 'active', 1, 1, 1)`,
    sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${sectionId}, ${teacher}, 1)`,
    // Open, and not sent yet.
    sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${TODAY}, ${START}, ${END},
          'extra', 'open', NULL, 1, 1)`,
  ]);
  [child, other] = [await student(), await student()];
  parentId = await guardian(child);
  parent = await seedSession(db, { personId: parentId, role: 'parent' });
  otherParentId = await guardian(other);
});
afterEach(() => {
  vi.useRealTimers();
});

async function student(): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
    sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
        VALUES (${randomId()}, ${id}, ${sectionId}, '2026-12-01', NULL, 1, NULL)`,
  ]);
  return id;
}
const link = (studentId: string, guardianId: string) =>
  db.commit([sql`INSERT INTO guardianships VALUES (${studentId}, ${guardianId}, 1)`]);
async function guardian(
  of: string,
  account: Parameters<typeof fx.account>[0] = { roles: ['parent'] },
): Promise<string> {
  const { personId } = await fx.account(account);
  await link(of, personId);
  return personId;
}

type App = typeof fx.app;
const racingApp = (before: () => Promise<unknown>): App => {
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
  return createFixture(TEST_ACCOUNTS, [], { appDb, config: fx.config }).app;
};

const PATH = () => `/class-sessions/${sectionId}/${TODAY}/${START}`;
const status = async (response: Promise<Response>): Promise<number> => (await response).status;
async function submit(exceptions: object[] = [], app: App = fx.app): Promise<number> {
  const list = await send(app, `/api/teacher${PATH()}`, { token });
  const { rosterHash } = (await list.json()) as { rosterHash: string | null };
  return status(
    send(app, `/api/teacher${PATH()}/attendance`, {
      method: 'PUT',
      token,
      body: { rosterHash: rosterHash ?? roster, exceptions },
    }),
  );
}
/** What the first request sent: a list that was submitted has none. */
let roster = '';
const correct = (
  who: string,
  to: string,
  version: number | null,
  extra: object = {},
  app: App = fx.app,
) =>
  status(
    send(app, `/api/admin${PATH()}/attendance/${who}`, {
      method: 'PATCH',
      token: admin,
      body: { status: to, version, ...extra },
    }),
  );
const evaluate = (version: number | null, memorization = 1, who = child) =>
  status(
    send(fx.app, `/api/teacher${PATH()}/evaluations/${who}`, {
      method: 'PUT',
      token,
      body: { memorization, tajweed: null, behavior: null, note: null, version },
    }),
  );
const inbox = async (as = parent, before?: string | null) => {
  const answer = await send(fx.app, `/api/inbox${before ? `?before=${before}` : ''}`, {
    token: as,
  });
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return InboxSchema.parse(await answer.json());
};
const kinds = async (as = parent) => (await inbox(as)).notices.map(({ kind }) => kind);
const seen = async (noticeIds: readonly string[], as = parent) => {
  const answer = await send(fx.app, '/api/inbox/seen', {
    method: 'POST',
    token: as,
    body: { noticeIds },
  });
  expect(answer.status).toBe(200);
  return InboxSeenSchema.parse(await answer.json());
};
const rows = (who: string) =>
  db.all(
    sql`SELECT person_id AS person, kind, revision, deliver_at AS due FROM notifications
        WHERE student_id = ${who} ORDER BY created_at, kind, revision, person_id`,
    z.object({ person: z.string(), kind: z.string(), revision: z.number(), due: z.number() }),
  );
const rowKinds = async (who: string) =>
  (await rows(who)).map(({ kind, revision }) => `${kind} ${revision}`);
/** Notices that only have to exist, one millisecond apart. */
async function plant(count: number, from = NOW): Promise<void> {
  await submit();
  const held = sql`(SELECT id FROM class_sessions WHERE section_id = ${sectionId})`;
  await db.commit([
    sql`DELETE FROM notifications`,
    ...Array.from(
      { length: count },
      (_, index) =>
        sql`INSERT INTO notifications VALUES (${randomId()}, ${parentId}, 'late', ${child}, ${held},
              ${index + 1}, 1, ${from - index}, NULL)`,
    ),
  ]);
}

describe('what is announced', () => {
  it('tells each parent the status of their own child, at once, the present one too', async () => {
    await db.commit([sql`UPDATE people SET gender = 'female' WHERE id = ${other}`]);
    expect(await submit([{ studentId: child, status: 'absent' }])).toBe(200);
    const { notices, next, unseen } = await inbox();
    expect(notices).toEqual([
      {
        noticeId: expect.stringMatching(/^[0-9a-f]{32}$/),
        kind: 'absent',
        studentId: child,
        studentName: `Synthetic ${child}`,
        studentGender: 'male',
        sectionName: `Synthetic ${sectionId}`,
        heldOn: TODAY,
        startsMinute: START,
        at: NOW,
        seen: false,
      },
    ]);
    expect([next, unseen]).toEqual([null, true]);
    const otherToken = await seedSession(db, { personId: otherParentId, role: 'parent' });
    expect((await inbox(otherToken)).notices).toMatchObject([
      { kind: 'present', studentId: other, studentGender: 'female' },
    ]);
  });

  it('tells both parents, and a parent of two about each child', async () => {
    const second = await guardian(child);
    await link(other, second);
    await submit();
    expect((await rows(child)).map(({ person }) => person).sort()).toEqual(
      [parentId, second].sort(),
    );
    const secondToken = await seedSession(db, { personId: second, role: 'parent' });
    expect((await inbox(secondToken)).notices).toHaveLength(2);
  });

  it('writes nothing for a parent whose account is disabled, or who is no parent any more', async () => {
    await guardian(child, { roles: ['parent'], status: 'disabled' });
    await guardian(child, { roles: ['teacher'] });
    await submit();
    expect((await rows(child)).map(({ person }) => person)).toEqual([parentId]);
  });

  it('names the new status of a correction, and counts each kind', async () => {
    await submit([{ studentId: child, status: 'absent' }]);
    vi.setSystemTime(NOW + 1);
    expect(await correct(child, 'late', 1)).toBe(200);
    vi.setSystemTime(NOW + 2);
    await correct(child, 'absent', 2);
    vi.setSystemTime(NOW + 3);
    await correct(child, 'late', 3);
    expect(await rowKinds(child)).toEqual([
      'absent 1',
      'corrected_late 1',
      'corrected_absent 1',
      'corrected_late 2',
    ]);
    expect(await kinds()).toEqual([
      'corrected_late',
      'corrected_absent',
      'corrected_late',
      'absent',
    ]);
  });

  it('announces a first status that is given later as a status, not as a correction', async () => {
    await submit();
    const late = await student();
    await guardian(late);
    expect(await correct(late, 'excused', null)).toBe(200);
    expect(await rowKinds(late)).toEqual(['excused 1']);
  });

  it('adds nothing for a request that changes nothing', async () => {
    const list = await send(fx.app, `/api/teacher${PATH()}`, { token });
    roster = ((await list.json()) as { rosterHash: string }).rosterHash;
    expect(await submit()).toBe(200);
    expect(await submit()).toBe(200);
    expect(await rowKinds(child)).toEqual(['present 1']);
    await correct(child, 'late', 1);
    expect(await correct(child, 'late', 1)).toBe(200);
    await evaluate(null);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS);
    expect(await evaluate(1)).toBe(200);
    expect(await rowKinds(child)).toEqual(['corrected_late 1', 'evaluation 1', 'present 1']);
  });
});

describe('an evaluation', () => {
  beforeEach(async () => {
    await submit();
    await db.commit([sql`DELETE FROM notifications`]);
  });

  it('is announced once, ten minutes after its first save, whatever is saved until then', async () => {
    await evaluate(null);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS - 1);
    await evaluate(1, 2);
    expect(await kinds()).toEqual([]);
    expect((await inbox()).unseen).toBe(false);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS);
    expect(await kinds()).toEqual(['evaluation']);
    expect(await rows(child)).toMatchObject([{ revision: 1, due: NOW + EVALUATION_DELAY_MS }]);
  });

  it('is announced again when it changes from the moment the first notice is due', async () => {
    await evaluate(null);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS);
    await evaluate(1, 2);
    expect(await rowKinds(child)).toEqual(['evaluation 1', 'evaluation 2']);
    // Counted for each parent.
    const second = await guardian(child);
    vi.setSystemTime(NOW + 3 * EVALUATION_DELAY_MS);
    await evaluate(2, 3);
    const counts = (await rows(child)).map(({ person, revision }) => [person, revision]);
    expect(counts).toContainEqual([parentId, 3]);
    expect(counts).toContainEqual([second, 1]);
  });

  it('tells a parent who was linked while the first notice was waiting', async () => {
    await evaluate(null);
    const second = await guardian(child);
    await evaluate(1, 2);
    expect((await rows(child)).map(({ person }) => person).sort()).toEqual(
      [parentId, second].sort(),
    );
  });

  it('is announced for each child of one parent', async () => {
    await link(other, parentId);
    await evaluate(null);
    await evaluate(null, 1, other);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS);
    const told = (await inbox()).notices.map(({ studentId }) => studentId);
    expect(told.sort()).toEqual([child, other].sort());
  });

  it('is not announced for the next assignment alone', async () => {
    const answer = send(fx.app, `/api/teacher/students/${child}/assignment`, {
      method: 'PUT',
      token,
      body: { assignmentId: randomId(), text: 'Synthetic', replaces: null },
    });
    expect(await status(answer)).toBe(200);
    expect(await rows(child)).toEqual([]);
  });

  it.each([
    ['waiting', 0],
    ['in the inbox', EVALUATION_DELAY_MS],
  ])('takes its notices along when it is removed: %s', async (_when, later) => {
    await correct(child, 'late', 1);
    await evaluate(null);
    vi.setSystemTime(NOW + later);
    expect(await correct(child, 'absent', 2, { removesEvaluation: 1 })).toBe(200);
    // What was said about the attendance stays.
    expect((await rowKinds(child)).sort()).toEqual(['corrected_absent 1', 'corrected_late 1']);
  });
});

describe('with the change, or not at all', () => {
  it('writes no notice when the submission is refused, and sees who is linked at that moment', async () => {
    const gone = racingApp(() =>
      db.commit([sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`]),
    );
    expect(await submit([], gone)).toBe(404);
    expect(await rows(child)).toEqual([]);
    await db.commit([sql`INSERT INTO section_teachers VALUES (${sectionId}, ${teacher}, 1)`]);
    // Unlinked, and another one linked, right before the write.
    const second = (await fx.account({ roles: ['parent'] })).personId;
    const moved = racingApp(async () => {
      await db.commit([sql`DELETE FROM guardianships WHERE student_id = ${child}`]);
      await link(child, second);
    });
    expect(await submit([], moved)).toBe(200);
    expect((await rows(child)).map(({ person }) => person)).toEqual([second]);
  });

  it('changes no status when the notice cannot be written', async () => {
    await submit();
    await db.commit([
      // The next one does not fit.
      sql`UPDATE notifications SET kind = 'corrected_late', revision = 9223372036854775807
          WHERE student_id = ${child}`,
    ]);
    expect(await correct(child, 'late', 1)).toBe(500);
    const marks = await db.all(
      sql`SELECT status FROM attendance WHERE student_id = ${child}`,
      z.object({ status: z.string() }),
    );
    expect(marks).toEqual([{ status: 'present' }]);
  });
});

describe('who reads it', () => {
  it('is for the parent role only, also for a teacher who is the parent', async () => {
    const both = await guardian(child, { roles: ['teacher', 'parent'] });
    await submit();
    const [asTeacher, asParent] = [
      await seedSession(db, { personId: both, role: 'teacher' }),
      await seedSession(db, { personId: both, role: 'parent' }),
    ];
    expect(await status(send(fx.app, '/api/inbox', { token: asTeacher }))).toBe(403);
    expect(await kinds(asParent)).toEqual(['present']);
  });

  it('hides everything at once when the child is unlinked, and links start empty', async () => {
    await submit();
    const unlink = send(fx.app, `/api/admin/students/${child}/guardians/${parentId}`, {
      method: 'DELETE',
      token: admin,
    });
    expect((await unlink).ok).toBe(true);
    expect(await rows(child)).toEqual([]);
    await link(child, parentId);
    expect(await inbox()).toEqual({ notices: [], next: null, unseen: false });
  });

  it('loses them on every path that ends a link, an older version of the Worker included', async () => {
    const trace = { trace: { requestId: randomId() } } as unknown as RequestScope;
    await submit();
    await unlinkAgain({ db }, trace, { studentId: child, guardianId: parentId }, NOW);
    expect(await rows(child)).toEqual([]);
    expect(await rows(other)).toHaveLength(1);
    await db.commit([sql`DELETE FROM guardianships WHERE student_id = ${other}`]);
    expect(await rows(other)).toEqual([]);
  });

  it('loses them with the status they are about', async () => {
    await submit();
    await db.commit([sql`DELETE FROM attendance WHERE student_id = ${child}`]);
    expect(await rows(child)).toEqual([]);
    expect(await rows(other)).toHaveLength(1);
  });

  it.each([
    ['anonymise', 'child'],
    ['anonymise', 'parent'],
    ['hardDelete', 'child'],
    ['hardDelete', 'parent'],
  ] as const)('is erased: %s of the %s', async (mode, whom) => {
    await submit();
    const statements = [];
    for (const participant of realParticipants) {
      if (participant.name !== 'notifications') continue;
      statements.push(...(await participant[mode](whom === 'child' ? child : parentId)));
    }
    await db.commit(statements);
    expect(await rows(child)).toEqual([]);
    expect(await rows(other)).toHaveLength(1);
  });

  it('skips a kind this version does not know', async () => {
    await submit();
    await db.commit([sql`UPDATE notifications SET kind = 'newer' WHERE student_id = ${child}`]);
    expect(await inbox()).toEqual({ notices: [], next: null, unseen: false });
  });
});

describe('pages and what was seen', () => {
  it('pages without a gap or a repeat, also through notices of the same moment', async () => {
    await plant(INBOX_PAGE_SIZE + 5);
    await db.commit([
      sql`UPDATE notifications SET deliver_at = ${NOW} WHERE person_id = ${parentId}`,
    ]);
    const first = await inbox();
    expect(first.notices).toHaveLength(INBOX_PAGE_SIZE);
    const second = await inbox(parent, first.next);
    expect([second.notices.length, second.next]).toEqual([5, null]);
    const ids = [...first.notices, ...second.notices].map(({ noticeId }) => noticeId);
    expect(new Set(ids).size).toBe(INBOX_PAGE_SIZE + 5);
  });

  it('has no next page when the last one is exactly full', async () => {
    await plant(INBOX_PAGE_SIZE);
    expect((await inbox()).next).toBeNull();
  });

  it('marks only what was shown', async () => {
    await plant(3);
    const ids = (await inbox()).notices.map(({ noticeId }) => noticeId);
    expect(await seen(ids.slice(0, 2))).toEqual({ unseen: true });
    expect((await inbox()).notices.map((one) => one.seen)).toEqual([true, true, false]);
    expect(await seen(ids)).toEqual({ unseen: false });
  });

  it('keeps the first time something was seen', async () => {
    await plant(1);
    const [id = ''] = (await inbox()).notices.map(({ noticeId }) => noticeId);
    await seen([id]);
    vi.setSystemTime(NOW + 5_000);
    await seen([id]);
    const times = await db.all(
      sql`SELECT seen_at AS at FROM notifications`,
      z.object({ at: z.number().nullable() }),
    );
    expect(times).toEqual([{ at: NOW }]);
  });

  it('ignores another parent’s notice, one that is not due, and an unknown ID, all alike', async () => {
    await submit();
    await evaluate(null);
    const all = await db.all(sql`SELECT id FROM notifications`, z.object({ id: z.string() }));
    const otherToken = await seedSession(db, { personId: otherParentId, role: 'parent' });
    await seen([...all.map(({ id }) => id), randomId()]);
    expect((await inbox(otherToken)).unseen).toBe(true);
    vi.setSystemTime(NOW + EVALUATION_DELAY_MS);
    expect((await inbox()).notices.map((one) => [one.kind, one.seen])).toEqual([
      ['evaluation', false],
      ['present', true],
    ]);
  });

  it.each(['x', '1-2', `${'9'.repeat(16)}-${'a'.repeat(32)}`])(
    'refuses a broken cursor: %s',
    async (before) => {
      expect(await status(send(fx.app, `/api/inbox?before=${before}`, { token: parent }))).toBe(
        400,
      );
    },
  );

  it.each([
    ['none', []],
    ['too many', Array.from({ length: INBOX_PAGE_SIZE + 1 }, () => 'a'.repeat(32))],
  ])('refuses to mark %s', async (_what, noticeIds) => {
    const answer = send(fx.app, '/api/inbox/seen', {
      method: 'POST',
      token: parent,
      body: { noticeIds },
    });
    expect(await status(answer)).toBe(400);
  });
});

describe('the cleanup', () => {
  const info = vi.fn();
  const warn = vi.fn();
  const scope = { logger: { info, warn } } as unknown as RequestScope;

  it('removes what is older than six months, in rounds, and says when it did not finish', async () => {
    await plant(5);
    const created = (time: number) =>
      db.commit([sql`UPDATE notifications SET created_at = ${time}, deliver_at = ${NOW}`]);
    await created(NOW - KEPT_MS);
    await createNotificationsCleanup({ db }).run(scope, NOW);
    expect(await rows(child)).toHaveLength(5);
    await created(NOW - KEPT_MS - 1);
    await createNotificationsCleanup({ db }, { rows: 2, rounds: 2 }).run(scope, NOW);
    expect(await rows(child)).toHaveLength(1);
    expect(warn).toHaveBeenLastCalledWith({
      event: 'notifications.cleaned',
      notices: 4,
      complete: false,
    });
    await createNotificationsCleanup({ db }, { rows: 2, rounds: 2 }).run(scope, NOW);
    expect(info).toHaveBeenLastCalledWith({
      event: 'notifications.cleaned',
      notices: 1,
      complete: true,
    });
    expect(await rows(child)).toEqual([]);
  });
});
