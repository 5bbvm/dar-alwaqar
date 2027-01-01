// The admin's home through the real route (T1.5), in workerd: the numbers, today's sessions, and the number of
// reads. The tests share the database, so each number is compared with the one before. Synthetic data only.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import { AdminHomeSchema, PeopleListSchema } from './model.ts';

const fx = createFixture();
const { db } = fx;
const day = (offset: number) => addDays(centerDate(Date.now()), offset);
const weekday = (offset: number) => new Date(`${day(offset)}T00:00:00Z`).getUTCDay();

let token = '';
beforeAll(async () => {
  const { personId } = await fx.account({ roles: ['admin'] });
  token = await seedSession(db, { personId, role: 'admin' });
});
beforeEach(() => db.commit([sql`DELETE FROM center_closures`, sql`DELETE FROM class_sessions`]));

async function home(app = fx.app) {
  const response = await send(app, '/api/admin/home', { token });
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  return AdminHomeSchema.parse(await response.json());
}
const sessionsOf = async (sectionId: string) =>
  (await home()).today.sessions.filter((session) => session.sectionId === sectionId);

async function student(): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, 'Synthetic Student', 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
  ]);
  return id;
}
const erase = (id: string) =>
  db.run(
    sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
        WHERE id = ${id}`,
  );
async function section(
  slots: readonly {
    weekday?: number;
    startsMinute: number;
    validFrom?: string;
    validTo?: string;
  }[] = [],
  name = `Synthetic ${randomId()}`,
): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${id}, ${name}, 'male', 'active', 1, 1, 1)`,
    ...slots.map(
      (slot) =>
        sql`INSERT INTO section_schedule (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
            VALUES (${randomId()}, ${id}, ${slot.weekday ?? weekday(0)}, ${slot.startsMinute},
              ${slot.startsMinute + 60}, ${slot.validFrom ?? day(-60)}, ${slot.validTo ?? null})`,
    ),
  ]);
  return id;
}
const enrol = (studentId: string, sectionId: string, startsOn: string, endsOn: string | null) =>
  db.run(sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
             VALUES (${randomId()}, ${studentId}, ${sectionId}, ${startsOn}, ${endsOn}, 1,
               ${endsOn === null ? null : 1})`);
const stored = (
  sectionId: string,
  startsMinute: number,
  kind: 'scheduled' | 'extra',
  status: 'open' | 'cancelled' | 'submitted',
  heldOn = day(0),
) =>
  db.run(sql`INSERT INTO class_sessions (id, section_id, held_on, starts_minute, ends_minute, kind, status,
               submitted_at, version, created_at)
             VALUES (${randomId()}, ${sectionId}, ${heldOn}, ${startsMinute}, ${startsMinute + 60},
               ${kind}, ${status}, ${status === 'submitted' ? 1 : null}, 1, 1)`);
const close = () =>
  db.run(sql`INSERT INTO center_closures (id, starts_on, ends_on, label, created_at)
             VALUES (${randomId()}, ${day(-1)}, ${day(1)}, 'Synthetic closure', 1)`);

describe('the numbers', () => {
  it('put every student in one of two groups, as the list does', async () => {
    const before = await home();
    const at = await section();
    await enrol(await student(), at, day(-3), null);
    await enrol(await student(), at, day(1), null);
    // Their last day was yesterday, or a mistake was closed on its own day.
    await enrol(await student(), at, day(-3), day(0));
    await enrol(await student(), at, day(0), day(0));
    await student();
    const erased = await student();
    await enrol(erased, at, day(-3), null);
    await erase(erased);
    await erase(await student());

    const after = await home();
    expect(after.enrolledStudents - before.enrolledStudents).toBe(2);
    expect(after.studentsWithoutSection - before.studentsWithoutSection).toBe(3);
    const list = await send(fx.app, '/api/admin/people/search', {
      method: 'POST',
      token,
      body: {
        list: 'students',
        search: '',
        awaitingFirstSignIn: false,
        withoutSection: true,
        offset: 0,
      },
    });
    const { total } = PeopleListSchema.parse(await list.json());
    expect(after.studentsWithoutSection).toBe(total);
  });

  it('count parents and teachers as their lists do: disabled ones, never erased ones', async () => {
    const before = await home();
    await fx.account({ roles: ['parent', 'teacher'] });
    await fx.account({ roles: ['parent'], status: 'disabled' });
    await erase((await fx.account({ roles: ['parent', 'teacher'] })).personId);
    const after = await home();
    expect(after.parents - before.parents).toBe(2);
    expect(after.teachers - before.teachers).toBe(1);
  });

  it('leave out the archived sections', async () => {
    const before = await home();
    await section();
    const archived = await section();
    await db.run(
      sql`UPDATE sections SET status = 'archived', archived_at = 1 WHERE id = ${archived}`,
    );
    expect((await home()).activeSections - before.activeSections).toBe(1);
  });
});

describe("today's sessions", () => {
  it('come by their start, then by name, with the teachers and nobody erased', async () => {
    const mark = randomId();
    const late = await section([{ startsMinute: 1080 }], `${mark} a`);
    const second = await section([{ startsMinute: 960 }], `${mark} c`);
    const first = await section([{ startsMinute: 960 }], `${mark} b`);
    const teacher = await fx.account({ roles: ['teacher'], fullName: 'Synthetic Teacher' });
    const gone = await fx.account({ roles: ['teacher'] });
    for (const [index, { personId }] of [gone, teacher].entries()) {
      await db.run(sql`INSERT INTO section_teachers (section_id, teacher_id, created_at)
                       VALUES (${first}, ${personId}, ${index + 1})`);
    }
    await erase(gone.personId);

    const { today } = await home();
    expect(today).toMatchObject({ day: day(0), closure: null });
    const mine = today.sessions.filter(({ sectionName }) => sectionName.startsWith(mark));
    expect(mine.map(({ sectionId }) => sectionId)).toEqual([first, second, late]);
    expect(mine[0]).toEqual({
      sectionId: first,
      sectionName: `${mark} b`,
      startsMinute: 960,
      endsMinute: 1020,
      cancelled: false,
      submitted: false,
      absent: 0,
      teachers: ['Synthetic Teacher'],
    });
  });

  it('follow the schedule in force today only', async () => {
    const edited = await section([
      { startsMinute: 600, validTo: day(0) },
      { startsMinute: 660, validFrom: day(0), validTo: day(1) },
      { startsMinute: 720, validFrom: day(1) },
      { startsMinute: 780, weekday: (weekday(0) + 1) % 7 },
    ]);
    expect((await sessionsOf(edited)).map(({ startsMinute }) => startsMinute)).toEqual([660]);
  });

  it('hold the extra and the cancelled ones, of this section and this day', async () => {
    const at = await section([{ startsMinute: 960 }]);
    const other = await section([{ startsMinute: 960 }]);
    await stored(at, 960, 'scheduled', 'cancelled');
    await stored(at, 600, 'extra', 'open');
    await stored(at, 720, 'extra', 'open', day(1));
    expect(
      (await sessionsOf(at)).map(({ startsMinute, cancelled }) => [startsMinute, cancelled]),
    ).toEqual([
      [600, false],
      [960, true],
    ]);
    expect(await sessionsOf(other)).toMatchObject([{ startsMinute: 960, cancelled: false }]);
  });

  it('are none on a closed day but the one with attendance, and the closure is named', async () => {
    const at = await section([{ startsMinute: 960 }]);
    await stored(at, 600, 'extra', 'open');
    await stored(at, 1080, 'extra', 'submitted');
    await close();
    const { today } = await home();
    expect(today.closure).toBe('Synthetic closure');
    expect(today.sessions).toMatchObject([{ sectionId: at, startsMinute: 1080 }]);
  });

  it('say whose attendance was sent, and how many were absent', async () => {
    const at = await section([{ startsMinute: 600 }, { startsMinute: 960 }]);
    await stored(at, 600, 'scheduled', 'submitted');
    for (const status of ['absent', 'absent', 'late', 'present']) {
      const who = await student();
      await enrol(who, at, day(-1), null);
      await db.run(sql`INSERT INTO attendance
        SELECT id, ${who}, ${status}, 1, 1 FROM class_sessions WHERE section_id = ${at}`);
    }
    expect(await sessionsOf(at)).toMatchObject([
      { startsMinute: 600, submitted: true, absent: 2 },
      { startsMinute: 960, submitted: false, absent: 0 },
    ]);
    // Someone erased is counted nowhere (D-133).
    await db.run(sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
      WHERE id = (SELECT student_id FROM attendance WHERE status = 'absent' LIMIT 1)`);
    expect((await sessionsOf(at))[0]).toMatchObject({ absent: 1 });
    await db.run(sql`DELETE FROM attendance`);
  });

  it('leave out a section archived earlier, and keep one that ends today', async () => {
    const [old, ending] = [
      await section([{ startsMinute: 960, validTo: day(0) }]),
      await section([{ startsMinute: 960, validTo: day(1) }]),
    ];
    for (const id of [old, ending]) {
      await db.run(sql`UPDATE sections SET status = 'archived', archived_at = 1 WHERE id = ${id}`);
    }
    expect(await sessionsOf(old)).toEqual([]);
    expect(await sessionsOf(ending)).toHaveLength(1);
  });
});

it('takes eleven reads after the session, whatever the size, and writes nothing', async () => {
  const recorder = recordingDatabase(sharedDb);
  const { app } = createFixture(TEST_ACCOUNTS, [], { appDb: recorder.db });
  await section([{ startsMinute: 960 }]);
  // Alone in the database, the admin is nobody the page names, and that read is skipped.
  await student();
  await home(app);
  const reads = recorder.reads.filter((text) => !/FROM\s+sessions/.test(text));
  expect(reads).toHaveLength(11);
  expect(recorder.writes).toEqual([]);
});

it("finds a day's sessions by the index", async () => {
  const plan = await db.all(
    sql`EXPLAIN QUERY PLAN SELECT id FROM class_sessions WHERE held_on = ${day(0)}`,
    z.object({ detail: z.string() }),
  );
  expect(plan).toEqual([{ detail: expect.stringContaining('class_sessions_day') }]);
});
