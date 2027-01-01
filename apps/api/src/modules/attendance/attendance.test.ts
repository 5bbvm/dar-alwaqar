// Attendance through the real routes (T2.2, D-134), in workerd: what a teacher sees, when they may submit, and
// every other request that can get there first. A race is made certain, not likely: the other write runs right
// before the guarded batch. The clock is fixed, because the window is counted from it. Synthetic data only.
import { addDays, centerTime } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { erasureService, realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import { SessionAttendanceSchema, TeacherSessionsSchema } from './model.ts';

const fx = createFixture();
const { db } = fx;
/** A Monday. The section meets at 16:00 to 17:30 every day, and it is 16:10. */
const TODAY = '2027-01-04';
const day = (offset: number) => addDays(TODAY, offset);
const [START, END] = [960, 1050];
const at = (heldOn: string, minute: number) => vi.setSystemTime(centerTime(heldOn, minute));

let teacher = '';
let token = '';
let admin = '';
let sectionId = '';
/** In the section for a month. */
let students: string[] = [];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(TODAY, START + 10);
  // The center is one for the whole file: a closure is refused over any section's attendance.
  await db.commit([
    sql`DELETE FROM center_closures`,
    sql`DELETE FROM attendance`,
    sql`DELETE FROM class_sessions`,
  ]);
  teacher = (await fx.account({ roles: ['teacher'] })).personId;
  token = await seedSession(db, { personId: teacher, role: 'teacher' });
  admin = await seedSession(db, {
    personId: (await fx.account({ roles: ['admin'] })).personId,
    role: 'admin',
  });
  sectionId = await section();
  students = [];
  for (const name of ['Synthetic C', 'Synthetic A', 'Synthetic B']) {
    students.push(await student(name));
  }
});
afterEach(() => {
  vi.useRealTimers();
});

async function section(teacherId = teacher): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1, 1)`,
    ...[0, 1, 2, 3, 4, 5, 6].map(
      (weekday) =>
        sql`INSERT INTO section_schedule
              (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
            VALUES (${randomId()}, ${id}, ${weekday}, ${START}, ${END}, ${day(-60)}, NULL)`,
    ),
    sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${id}, ${teacherId}, 1)`,
  ]);
  return id;
}
async function student(
  fullName = 'Synthetic Student',
  { from = day(-30), to = null }: { from?: string; to?: string | null } = {},
): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, ${fullName}, 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
    sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
        VALUES (${randomId()}, ${id}, ${sectionId}, ${from}, ${to}, 1, ${to === null ? null : 1})`,
  ]);
  return id;
}
const enrollmentOf = async (studentId: string) =>
  (
    await db.first(
      sql`SELECT id FROM enrollments WHERE student_id = ${studentId}`,
      z.object({ id: z.string() }),
    )
  )?.id ?? '';
const endOf = async (studentId: string) =>
  (
    await db.first(
      sql`SELECT ends_on AS "day" FROM enrollments WHERE student_id = ${studentId}`,
      z.object({ day: z.string().nullable() }),
    )
  )?.day;

type App = typeof fx.app;
/** A database that lets `before` happen right before its first batch: the other request that got there first. */
const racingDb = (before: () => Promise<unknown>): Database => {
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
  return appDb;
};
const racingApp = (before: () => Promise<unknown>): App =>
  createFixture(TEST_ACCOUNTS, [], { appDb: racingDb(before) }).app;

interface Options {
  readonly heldOn?: string;
  readonly start?: number | string;
  readonly of?: string;
  readonly app?: App;
  readonly as?: string;
}
const pathOf = ({ heldOn = TODAY, start = START, of = sectionId }: Options) =>
  `/api/teacher/class-sessions/${of}/${heldOn}/${start}`;
const open = (options: Options = {}) =>
  send(options.app ?? fx.app, pathOf(options), { token: options.as ?? token });
async function roster(options: Options = {}) {
  const response = await open(options);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return SessionAttendanceSchema.parse(await response.json());
}
type Exceptions = readonly { studentId: string; status: string }[];
/** Sends with the list as it is now, unless another hash is given. */
async function submit(exceptions: Exceptions = [], options: Options & { hash?: string } = {}) {
  const hash = options.hash ?? (await roster(options)).rosterHash;
  return send(options.app ?? fx.app, `${pathOf(options)}/attendance`, {
    method: 'PUT',
    token: options.as ?? token,
    body: { rosterHash: hash, exceptions },
  });
}
const teacherCancels = (options: Options = {}) =>
  send(options.app ?? fx.app, '/api/teacher/class-sessions/cancel', {
    method: 'POST',
    token,
    body: {
      sectionId: options.of ?? sectionId,
      heldOn: options.heldOn ?? TODAY,
      startsMinute: options.start ?? START,
    },
  });
const asAdmin = (method: string, path: string, body: unknown, app: App = fx.app) =>
  send(app, `/api/admin/${path}`, { method, token: admin, body });
const adminCancels = (app?: App) =>
  asAdmin('POST', 'class-sessions/cancel', { sectionId, heldOn: TODAY, startsMinute: START }, app);
const close = (app?: App) =>
  asAdmin(
    'POST',
    'closures',
    { closureId: randomId(), startsOn: TODAY, endsOn: TODAY, label: 'Synthetic' },
    app,
  );
const end = async (studentId: string, endsOn: string, app?: App) =>
  asAdmin(
    'POST',
    `students/${studentId}/enrollments/${await enrollmentOf(studentId)}/end`,
    { endsOn },
    app,
  );
/** The status, and the problem's code if there is one. */
async function outcome(response: Promise<Response>): Promise<string> {
  const answer = await response;
  if (answer.status === 204) return '204';
  return `${answer.status} ${((await answer.json()) as { code?: string }).code ?? ''}`.trim();
}
const marks = async () =>
  (
    await db.all(
      sql`SELECT mark.student_id AS student, mark.status, held.held_on AS heldOn
          FROM attendance AS mark JOIN class_sessions AS held ON held.id = mark.session_id
          WHERE held.section_id = ${sectionId}`,
      z.object({ student: z.string(), status: z.string(), heldOn: z.string() }),
    )
  )
    .map(({ student: who, status, heldOn }) => `${heldOn} ${students.indexOf(who)} ${status}`)
    .sort();
const rows = async () =>
  (
    await db.all(
      sql`SELECT held_on || ' ' || starts_minute || '-' || ends_minute || ' ' || kind || ' ' || status
            || ' ' || version AS text
          FROM class_sessions WHERE section_id = ${sectionId} ORDER BY held_on, starts_minute`,
      z.object({ text: z.string() }),
    )
  ).map(({ text }) => text);
const audited = async () =>
  (
    await db.all(
      sql`SELECT actor_id AS actor, action, details FROM audit_log
          WHERE subject_id = ${sectionId} ORDER BY id`,
      z.object({ actor: z.string(), action: z.string(), details: z.string() }),
    )
  ).map(({ actor, action, details }) => [actor, action, JSON.parse(details)]);

async function list(app: App = fx.app) {
  const response = await send(app, '/api/teacher/class-sessions', { token });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return TeacherSessionsSchema.parse(await response.json());
}
const brief = async () => {
  const { today, pending } = await list();
  const text = (sessions: typeof today) =>
    sessions.map(({ heldOn, startsMinute, state, students: n }) =>
      [heldOn, startsMinute, state, n].join(' '),
    );
  return { today: text(today), pending: text(pending) };
};

describe('the list of sessions', () => {
  it('holds today, and the earlier ones that can still be sent, each with its time', async () => {
    at(TODAY, START);
    expect(await brief()).toEqual({
      today: [`${TODAY} 960 open 3`],
      // Two days ago at 17:30 plus 48 hours is today at 17:30.
      pending: [`${day(-2)} 960 open 3`, `${day(-1)} 960 open 3`],
    });
    at(TODAY, END);
    expect((await brief()).pending).toEqual([`${day(-1)} 960 open 3`]);
    const { day: today, closure, today: sessions } = await list();
    expect({ today, closure }).toEqual({ today: TODAY, closure: null });
    expect(sessions).toMatchObject([
      {
        sectionId,
        endsMinute: END,
        opensAt: centerTime(TODAY, START),
        closesAt: centerTime(day(2), END),
      },
    ]);
  });

  it('leaves out what was sent or not held earlier, and keeps today’s', async () => {
    expect((await submit([], { heldOn: day(-1) })).status).toBe(200);
    expect((await teacherCancels({ heldOn: day(-2) })).status).toBe(204);
    expect((await submit()).status).toBe(200);
    expect(await brief()).toEqual({ today: [`${TODAY} 960 submitted 3`], pending: [] });
  });

  it('keeps a session whose schedule ended since, with its own hours', async () => {
    await db.commit([
      sql`UPDATE section_schedule SET valid_to = ${TODAY} WHERE section_id = ${sectionId}`,
    ]);
    expect(await brief()).toEqual({
      today: [],
      pending: [`${day(-2)} 960 open 3`, `${day(-1)} 960 open 3`],
    });
  });

  it('keeps one that ended at midnight two days ago until the end of today', async () => {
    await db.commit([
      sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${day(-2)}, 1380, 1440,
            'extra', 'open', NULL, 1, 1)`,
    ]);
    at(TODAY, 1439);
    expect((await brief()).pending).toContain(`${day(-2)} 1380 open 3`);
    expect((await submit([], { heldOn: day(-2), start: 1380 })).status).toBe(200);
  });

  it('counts who was in the section that day, and nobody who was erased', async () => {
    await student('Synthetic left', { to: TODAY });
    await student('Synthetic new', { from: TODAY });
    const erased = await student('Synthetic erased');
    await erasureService(realParticipants).run({
      personId: erased,
      mode: 'anonymise',
      actorId: null,
    });
    expect(await brief()).toEqual({
      today: [`${TODAY} 960 open 4`],
      pending: [`${day(-2)} 960 open 4`, `${day(-1)} 960 open 4`],
    });
  });

  it('asks nothing for a section without students, and names the closure of today', async () => {
    await db.commit([
      sql`DELETE FROM enrollments WHERE section_id = ${sectionId}`,
      sql`INSERT INTO center_closures VALUES (${randomId()}, ${TODAY}, ${day(3)}, 'Synthetic closure', 1)`,
    ]);
    expect(await list()).toEqual({
      now: centerTime(TODAY, START + 10),
      day: TODAY,
      closure: 'Synthetic closure',
      today: [],
      pending: [],
    });
  });

  it('shows no other teacher’s section, and none after the teacher is removed from it', async () => {
    const other = await section((await fx.account({ roles: ['teacher'] })).personId);
    expect((await list()).today.map((session) => session.sectionId)).toEqual([sectionId]);
    expect(other).not.toBe(sectionId);
    await db.run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`);
    expect(await brief()).toEqual({ today: [], pending: [] });
  });

  it('takes six reads after the session, whatever the number of sections', async () => {
    await section();
    const recorder = recordingDatabase(sharedDb);
    await list(createFixture(TEST_ACCOUNTS, [], { appDb: recorder.db }).app);
    expect(recorder.reads.filter((text) => !/FROM\s+sessions/.test(text))).toHaveLength(6);
    expect(recorder.writes).toEqual([]);
  });
});

describe('one session', () => {
  it('lists its students by name, and what to send with them', async () => {
    const view = await roster();
    expect(view).toMatchObject({ state: 'open', submittedAt: null, startsMinute: START });
    expect(view.now).toBe(centerTime(TODAY, START + 10));
    expect(view.students.map(({ fullName, status }) => [fullName, status])).toEqual([
      ['Synthetic A', null],
      ['Synthetic B', null],
      ['Synthetic C', null],
    ]);
    expect(view.rosterHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('gives no names before it starts, when it was not held, or when it is too late', async () => {
    const nobody = { students: [], rosterHash: null };
    at(TODAY, START - 1);
    expect(await roster()).toMatchObject(nobody);
    at(day(2), END);
    expect(await roster()).toMatchObject({ ...nobody, state: 'open' });
    at(TODAY, START);
    expect((await roster()).students).toHaveLength(3);
    await teacherCancels();
    expect(await roster()).toMatchObject({ ...nobody, state: 'cancelled' });
  });

  it('is not found in another section, on a day or at a time without one, or under a closure', async () => {
    const other = await section((await fx.account({ roles: ['teacher'] })).personId);
    const answers = [
      await open({ of: other }),
      await open({ of: randomId() }),
      await open({ start: START + 1 }),
      await open({ heldOn: day(-61) }),
    ];
    await close();
    answers.push(await open());
    for (const answer of answers) {
      expect(answer.status).toBe(404);
      expect(await answer.json()).toMatchObject({ code: 'not_found' });
    }
    for (const bad of [{ heldOn: '2027-02-30' }, { start: 1440 }, { start: 'x' }, { of: 'x' }]) {
      expect((await open(bad)).status).toBe(400);
    }
  });

  it('stays readable after its time, without the name of someone erased since', async () => {
    const [first = '', second = ''] = students;
    await submit([{ studentId: first, status: 'absent' }]);
    await erasureService(realParticipants).run({
      personId: second,
      mode: 'anonymise',
      actorId: null,
    });
    at(day(20), 0);
    const view = await roster();
    expect(view).toMatchObject({
      state: 'submitted',
      submittedAt: centerTime(TODAY, START + 10),
      rosterHash: null,
    });
    expect(view.students.map(({ fullName, status }) => [fullName, status])).toEqual([
      ['Synthetic B', 'present'],
      ['Synthetic C', 'absent'],
    ]);
    expect(await marks()).toHaveLength(3);
  });
});

describe('submitting', () => {
  it('marks the exceptions, and everyone else as present, in one step with its entry', async () => {
    const [first = '', second = ''] = students;
    const response = await submit([
      { studentId: first, status: 'absent' },
      { studentId: second, status: 'excused' },
    ]);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(SessionAttendanceSchema.parse(await response.json())).toMatchObject({
      state: 'submitted',
      students: [{ status: 'excused' }, { status: 'present' }, { status: 'absent' }],
    });
    expect(await marks()).toEqual([
      `${TODAY} 0 absent`,
      `${TODAY} 1 excused`,
      `${TODAY} 2 present`,
    ]);
    expect(await rows()).toEqual([`${TODAY} 960-1050 scheduled submitted 1`]);
    expect(await audited()).toEqual([
      [teacher, 'attendance.submitted', { heldOn: TODAY, startsMinute: START }],
    ]);
  });

  it('is possible from the start until 48 hours after the end, and not a moment around it', async () => {
    const hash = (await roster()).rosterHash ?? '';
    vi.setSystemTime(centerTime(TODAY, START) - 1);
    expect(await outcome(submit([], { hash }))).toBe('409 session_not_open');
    vi.setSystemTime(centerTime(day(2), END));
    expect(await outcome(submit([], { hash }))).toBe('409 session_not_open');
    expect(await marks()).toEqual([]);
    vi.setSystemTime(centerTime(day(2), END) - 1);
    expect(await outcome(submit([], { hash }))).toBe('200');
    vi.setSystemTime(centerTime(day(1), START));
    expect(await outcome(submit([], { heldOn: day(1) }))).toBe('200');
  });

  it('answers a repeated request as the first, also after the time, and refuses another result', async () => {
    const [first = ''] = students;
    const hash = (await roster()).rosterHash ?? '';
    const absent = [{ studentId: first, status: 'absent' }];
    expect(await outcome(submit(absent, { hash }))).toBe('200');
    at(day(9), 0);
    expect(await outcome(submit(absent, { hash }))).toBe('200');
    for (const [exceptions, other] of [
      [[], hash],
      [[{ studentId: first, status: 'late' }], hash],
      [[...absent, { studentId: randomId(), status: 'late' }], hash],
      [absent, 'a'.repeat(64)],
    ] as const) {
      expect(await outcome(submit(exceptions, { hash: other }))).toBe('409 session_submitted');
    }
    expect(await audited()).toHaveLength(1);
    expect(await rows()).toEqual([`${TODAY} 960-1050 scheduled submitted 1`]);
  });

  it('refuses a list that changed, someone who is not on it, and the same student twice', async () => {
    const [first = ''] = students;
    const hash = (await roster()).rosterHash ?? '';
    const late = { studentId: first, status: 'late' };
    for (const bad of [[late, { ...late, status: 'absent' }], [{ ...late, status: 'present' }]]) {
      expect(await outcome(submit(bad))).toBe('400 validation_failed');
    }
    expect(await outcome(submit([{ studentId: randomId(), status: 'late' }]))).toBe(
      '422 validation_failed',
    );
    await student('Synthetic new');
    expect(await outcome(submit([], { hash }))).toBe('409 roster_changed');
    expect(await marks()).toEqual([]);
  });

  it('refuses a cancelled session, one with nobody in it, and another teacher’s', async () => {
    const hash = (await roster()).rosterHash ?? '';
    const other = await section((await fx.account({ roles: ['teacher'] })).personId);
    expect(await outcome(submit([], { hash, of: other }))).toBe('404 not_found');
    expect(await outcome(submit([], { hash, start: START + 1 }))).toBe('404 not_found');
    await teacherCancels();
    expect(await outcome(submit([], { hash }))).toBe('409 session_not_open');
    await db.run(sql`DELETE FROM enrollments WHERE section_id = ${sectionId}`);
    expect(await outcome(submit([], { hash, heldOn: day(-1) }))).toBe('409 session_not_open');
  });

  it('takes the row of an extra or a restored session, with the hours it has now', async () => {
    const extra = { sessionId: randomId(), sectionId, heldOn: TODAY, startsMinute: 600 };
    await asAdmin('POST', 'class-sessions', { ...extra, endsMinute: 660 });
    expect(await outcome(submit([], { start: 600 }))).toBe('200');
    await adminCancels();
    await asAdmin('POST', 'class-sessions/restore', {
      sectionId,
      heldOn: TODAY,
      startsMinute: START,
    });
    await db.run(
      sql`UPDATE section_schedule SET ends_minute = 1060 WHERE section_id = ${sectionId}`,
    );
    expect(await outcome(submit())).toBe('200');
    expect(await rows()).toEqual([
      `${TODAY} 600-660 extra submitted 2`,
      `${TODAY} 960-1060 scheduled submitted 3`,
    ]);
    expect(await marks()).toHaveLength(6);
  });
});

describe('two at once', () => {
  const nothingWritten = async () => expect(await marks()).toEqual([]);

  it('keeps the first of two teachers’ results', async () => {
    const [first = ''] = students;
    const colleague = (await fx.account({ roles: ['teacher'] })).personId;
    await db.run(sql`INSERT INTO section_teachers VALUES (${sectionId}, ${colleague}, 1)`);
    const as = await seedSession(db, { personId: colleague, role: 'teacher' });
    const app = racingApp(() => submit([{ studentId: first, status: 'late' }], { as }));
    expect(await outcome(submit([], { app }))).toBe('409 session_submitted');
    expect(await marks()).toContain(`${TODAY} 0 late`);
    expect(await audited()).toMatchObject([[colleague, 'attendance.submitted', {}]]);
  });

  it.each<[string, () => Promise<unknown>, string]>([
    ['a cancellation', () => adminCancels(), '409 session_not_open'],
    ['a closure', () => close(), '404 not_found'],
    ['a new student', () => student('Synthetic new'), '409 roster_changed'],
    ['an ending', () => end(students[0] ?? '', TODAY), '409 roster_changed'],
    [
      'an erasure',
      () =>
        db.run(
          sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
              WHERE id = ${students[0] ?? ''}`,
        ),
      '409 roster_changed',
    ],
    [
      'the removal of the teacher',
      () => db.run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`),
      '404 not_found',
    ],
    [
      'a disabled account',
      () => db.run(sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${teacher}`),
      '401 unauthenticated',
    ],
    [
      'the end of the role',
      () => db.run(sql`UPDATE account_roles SET role = 'parent' WHERE person_id = ${teacher}`),
      '401 unauthenticated',
    ],
    [
      'a sign-out',
      () => db.run(sql`DELETE FROM sessions WHERE person_id = ${teacher}`),
      '401 unauthenticated',
    ],
  ])('writes nothing after %s that came first', async (_name, before, answer) => {
    expect(await outcome(submit([], { app: racingApp(before) }))).toBe(answer);
    await nothingWritten();
    expect(JSON.stringify(await audited())).not.toContain('attendance.submitted');
  });

  it('takes the hours of a schedule that changed right before', async () => {
    const app = racingApp(() =>
      db.commit([
        sql`UPDATE section_schedule SET ends_minute = 1060 WHERE section_id = ${sectionId}`,
        sql`UPDATE sections SET version = version + 1 WHERE id = ${sectionId}`,
      ]),
    );
    expect(await outcome(submit([], { app }))).toBe('200');
    expect(await rows()).toEqual([`${TODAY} 960-1060 scheduled submitted 1`]);
  });

  it('writes nothing for one student who was replaced by another', async () => {
    const app = racingApp(async () => {
      await end(students[0] ?? '', TODAY);
      await student('Synthetic new');
    });
    expect(await outcome(submit([], { app }))).toBe('409 roster_changed');
    await nothingWritten();
  });

  it('refuses a cancellation, a closure and an ending that come after it', async () => {
    const first = students[0] ?? '';
    const sent = () => racingApp(() => submit());
    expect(await outcome(adminCancels(sent()))).toBe('409 session_submitted');
    expect(await rows()).toEqual([`${TODAY} 960-1050 scheduled submitted 1`]);
    const closed = await close();
    expect(await closed.json()).toEqual({ saved: false, submittedOn: TODAY });
    expect(await outcome(end(first, TODAY))).toBe('409 attendance_recorded');
    expect(await outcome(teacherCancels())).toBe('409 session_submitted');
  });

  it.each([
    ['an ending', (app: App) => end(students[0] ?? '', TODAY, app)],
    [
      'a transfer',
      async (app: App) => {
        const first = students[0] ?? '';
        return asAdmin(
          'POST',
          `students/${first}/enrollments/${await enrollmentOf(first)}/transfer`,
          { enrollmentId: randomId(), sectionId: await section(), startsOn: TODAY },
          app,
        );
      },
    ],
  ])('refuses %s when the attendance came right before it', async (_name, change) => {
    expect(await outcome(change(racingApp(() => submit())))).toBe('409 attendance_recorded');
    expect(await endOf(students[0] ?? '')).toBeNull();
    expect(await marks()).toHaveLength(3);
  });
});

describe('a session that was not held', () => {
  it('is cancelled by its teacher in its time, once, with an entry', async () => {
    expect(await outcome(teacherCancels())).toBe('204');
    at(day(5), 0);
    expect(await outcome(teacherCancels())).toBe('204');
    expect(await rows()).toEqual([`${TODAY} 960-1050 scheduled cancelled 1`]);
    expect(await audited()).toEqual([
      [teacher, 'class_session.cancelled', { heldOn: TODAY, startsMinute: START }],
    ]);
  });

  it('is refused before the start, after 48 hours, and in another section', async () => {
    vi.setSystemTime(centerTime(TODAY, START) - 1);
    expect(await outcome(teacherCancels())).toBe('409 session_not_open');
    vi.setSystemTime(centerTime(day(2), END));
    expect(await outcome(teacherCancels())).toBe('409 session_not_open');
    vi.setSystemTime(centerTime(day(2), END) - 1);
    const other = await section((await fx.account({ roles: ['teacher'] })).personId);
    expect(await outcome(teacherCancels({ of: other }))).toBe('404 not_found');
    expect(await rows()).toEqual([]);
    expect(await outcome(teacherCancels())).toBe('204');
  });

  it('stays when the teacher was removed or signed out right before', async () => {
    const removed = racingApp(() =>
      db.run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`),
    );
    expect(await outcome(teacherCancels({ app: removed }))).toBe('404 not_found');
    await db.run(sql`INSERT INTO section_teachers VALUES (${sectionId}, ${teacher}, 1)`);
    const signedOut = racingApp(() =>
      db.run(sql`DELETE FROM sessions WHERE person_id = ${teacher}`),
    );
    expect(await outcome(teacherCancels({ app: signedOut }))).toBe('401 unauthenticated');
    expect(await rows()).toEqual([]);
  });
});

describe('a student with attendance', () => {
  it('leaves the section on the next day at the earliest', async () => {
    const first = students[0] ?? '';
    await submit();
    expect(await outcome(end(first, TODAY))).toBe('409 attendance_recorded');
    expect(await outcome(end(first, day(-3)))).toBe('409 attendance_recorded');
    expect(await outcome(end(first, day(1)))).toBe('204');
    expect(await endOf(first)).toBe(day(1));
  });

  it('is erased from the next day on, and stays in the backup’s order of things', async () => {
    const [first = '', second = '', third = ''] = students;
    await submit([{ studentId: first, status: 'absent' }], { heldOn: day(-1) });
    const erase = (personId: string, mode: 'anonymise' | 'hard_delete') =>
      erasureService(realParticipants).run({ personId, mode, actorId: null });
    await erase(first, 'anonymise');
    expect(await endOf(first)).toBe(TODAY);
    await submit();
    await erase(second, 'anonymise');
    expect(await endOf(second)).toBe(day(1));
    await erase(third, 'hard_delete');
    expect(await marks()).toEqual([
      `${day(-1)} 0 absent`,
      `${day(-1)} 1 present`,
      `${TODAY} 1 present`,
    ]);
  });
});

describe('an erasure', () => {
  it.each([
    ['anonymise', day(1), 3],
    ['hard_delete', undefined, 2],
  ] as const)(
    'that a submission overtakes (%s) leaves no mark outside an enrolment',
    async (mode, endsOn, left) => {
      const [first = ''] = students;
      const overtaken = racingDb(() => submit());
      await erasureService(realParticipants, overtaken).run({
        personId: first,
        mode,
        actorId: null,
      });
      expect(await marks()).toHaveLength(left);
      const stays = await db.all(
        sql`SELECT ends_on AS endsOn FROM enrollments WHERE student_id = ${first}`,
        z.object({ endsOn: z.string().nullable() }),
      );
      expect(stays).toEqual(endsOn === undefined ? [] : [{ endsOn }]);
    },
  );
});

describe('the database', () => {
  const held = async (status: 'open' | 'cancelled' = 'open', heldOn = TODAY) => {
    const id = randomId();
    await db.run(
      sql`INSERT INTO class_sessions VALUES (${id}, ${sectionId}, ${heldOn}, 600, 660, 'extra', ${status},
            NULL, 1, 1)`,
    );
    return id;
  };
  const mark = (session: string, studentId: string, status = 'present') =>
    db.run(sql`INSERT INTO attendance VALUES (${session}, ${studentId}, ${status}, 1, 1)`);

  it('takes no mark outside an enrolment, for a cancelled session, or with another status', async () => {
    const [first = ''] = students;
    const left = await student('Synthetic left', { to: TODAY });
    const later = await student('Synthetic later', { from: day(1) });
    const session = await held();
    for (const who of [left, later]) {
      await expect(mark(session, who)).rejects.toThrow('attendance needs an enrolment');
    }
    await expect(mark(session, first, 'gone')).rejects.toThrow('CHECK');
    await expect(mark(await held('cancelled', day(-1)), first)).rejects.toThrow(
      'attendance needs an enrolment',
    );
    await mark(session, first);
    await expect(mark(session, first)).rejects.toThrow('UNIQUE');
  });

  it('keeps a mark with its student and session, and a session with its marks', async () => {
    const [first = '', second = ''] = students;
    const session = await held();
    await mark(session, first);
    await expect(
      db.run(sql`UPDATE attendance SET student_id = ${second} WHERE session_id = ${session}`),
    ).rejects.toThrow('attendance keeps its student');
    await expect(db.run(sql`DELETE FROM class_sessions WHERE id = ${session}`)).rejects.toThrow(
      'FOREIGN KEY',
    );
  });

  it('finds a student’s marks by the index', async () => {
    const plan = await db.all(
      sql`EXPLAIN QUERY PLAN SELECT session_id FROM attendance WHERE student_id = ${randomId()}`,
      z.object({ detail: z.string() }),
    );
    expect(plan).toEqual([{ detail: expect.stringContaining('attendance_student') }]);
  });
});
