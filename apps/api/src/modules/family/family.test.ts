// What a parent reads, through the real routes (T3.3), in workerd. Two families share a teacher and a section, and
// neither ever sees anything of the other. The clock is fixed. Synthetic data only.
import { addDays, centerTime } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { ChildRecordSchema, ChildrenSchema } from './model.ts';

const fx = createFixture();
const { db } = fx;
/** A Monday, 16:20. The section meets on Mondays and Wednesdays at 16:00 to 17:30. */
const TODAY = '2027-01-04';
const day = (offset: number) => addDays(TODAY, offset);
const [START, END] = [960, 1050];
const NOTE = 'SYNTHETIC-NOTE أتقن الصفحة الأولى';
const TASK = 'SYNTHETIC-TASK من 1 إلى 5';

let teacherId = '';
let teacher = '';
let sectionId = '';
let [parent, token, child] = ['', '', ''];
let [otherParent, otherToken, otherChild] = ['', '', ''];
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(centerTime(TODAY, START + 20));
  await db.commit([sql`DELETE FROM center_closures`, sql`DELETE FROM center_settings`]);
  teacherId = (await fx.account({ roles: ['teacher'] })).personId;
  teacher = await seedSession(db, { personId: teacherId, role: 'teacher' });
  sectionId = await section();
  [parent, token] = await family();
  [otherParent, otherToken] = await family();
  child = await student([parent]);
  otherChild = await student([otherParent]);
});
afterEach(() => {
  vi.useRealTimers();
});

async function family(): Promise<[string, string]> {
  const { personId } = await fx.account({ roles: ['parent'] });
  return [personId, await seedSession(db, { personId, role: 'parent' })];
}
async function section(weekdays: readonly number[] = [1, 3], start = START): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, group_link, status, version, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', ${`https://example.com/${id}`}, 'active', 1, 1, 1)`,
    sql`INSERT INTO section_teachers (section_id, teacher_id, created_at)
        VALUES (${id}, ${teacherId}, 1)`,
    ...weekdays.map(
      (weekday) => sql`INSERT INTO section_schedule
            (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
          VALUES (${randomId()}, ${id}, ${weekday}, ${start}, ${start + 90}, ${day(-60)}, NULL)`,
    ),
  ]);
  return id;
}
const enrol = (who: string, into: string, from: string, to: string | null = null) =>
  db.commit([
    sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
        VALUES (${randomId()}, ${who}, ${into}, ${from}, ${to}, 1, ${to === null ? null : 1})`,
  ]);
let linkedAt = 0;
const link = (who: string, to: string) => {
  linkedAt += 1;
  return db.commit([sql`INSERT INTO guardianships VALUES (${who}, ${to}, ${linkedAt})`]);
};
const unlink = (who: string, from: string) =>
  db.commit([sql`DELETE FROM guardianships WHERE student_id = ${who} AND guardian_id = ${from}`]);
async function student(
  parents: readonly string[],
  { gender = 'male', enrolled = true } = {},
): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, ${gender}, 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
  ]);
  if (enrolled) await enrol(id, sectionId, day(-60));
  for (const one of parents) await link(id, one);
  return id;
}
/** A session whose attendance was sent. */
async function held(
  marks: readonly (readonly [string, string])[],
  heldOn = TODAY,
  { of = sectionId, start = START } = {},
): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO class_sessions VALUES (${id}, ${of}, ${heldOn}, ${start}, ${start + 90}, 'extra',
          'submitted', 1, 1, 1)`,
    ...marks.map(
      ([who, status]) => sql`INSERT INTO attendance VALUES (${id}, ${who}, ${status}, 1, 1)`,
    ),
  ]);
  return id;
}
/** As the teacher's page does it, so that the texts are sealed by the real code. */
async function evaluate(who: string, note: string | null = NOTE): Promise<void> {
  const answer = await send(
    fx.app,
    `/api/teacher/class-sessions/${sectionId}/${TODAY}/${START}/evaluations/${who}`,
    {
      method: 'PUT',
      token: teacher,
      body: { memorization: 1, tajweed: 2, behavior: null, note, version: null },
    },
  );
  expect(answer.status).toBe(200);
}
async function assign(who: string, text = TASK): Promise<void> {
  const answer = await send(fx.app, `/api/teacher/students/${who}/assignment`, {
    method: 'PUT',
    token: teacher,
    body: { assignmentId: randomId(), text, replaces: null },
  });
  expect(answer.status).toBe(200);
}

type App = typeof fx.app;
/** The body as it was sent. Parsing drops a field that the contract does not name, at any depth: here it fails. */
function asSent<T>(schema: z.ZodType<T>, body: unknown): T {
  const parsed = schema.parse(body);
  expect(body).toEqual(parsed);
  return parsed;
}
const children = async (as = token, app: App = fx.app) => {
  const answer = await send(app, '/api/parent/children', { token: as });
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return asSent(ChildrenSchema, await answer.json());
};
const only = async (as = token) => {
  const [first, ...rest] = (await children(as)).children;
  expect(rest).toEqual([]);
  if (first === undefined) throw new Error('No child');
  return first;
};
const askRecord = (who = child, before = '', as = token, app: App = fx.app) =>
  send(app, `/api/parent/children/${who}/history${before && `?before=${before}`}`, { token: as });
const record = async (who = child, before = '', as = token, app: App = fx.app) => {
  const answer = await askRecord(who, before, as, app);
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return asSent(ChildRecordSchema, await answer.json());
};

describe("the parent's children", () => {
  it('gives the newest class, the next one, the assignment, and how to reach the center', async () => {
    await db.commit([
      sql`INSERT INTO center_settings (id, contact_phone, group_link, version, updated_at)
          VALUES (1, '+96265550100', 'https://example.com/center', 1, 1)`,
    ]);
    const sessionId = await held([
      [child, 'late'],
      [otherChild, 'present'],
    ]);
    await held([[child, 'absent']], day(-5));
    await evaluate(child);
    await assign(child);
    const sectionName = `Synthetic ${sectionId}`;
    expect(await children()).toEqual({
      children: [
        {
          studentId: child,
          fullName: `Synthetic ${child}`,
          gender: 'male',
          section: { name: sectionName, groupLink: `https://example.com/${sectionId}` },
          last: {
            sessionId,
            sectionName,
            heldOn: TODAY,
            startsMinute: START,
            status: 'late',
            evaluation: {
              memorization: 1,
              tajweed: 2,
              behavior: null,
              note: NOTE,
              noteUnavailable: false,
            },
          },
          next: { sectionName, heldOn: day(2), startsMinute: START, endsMinute: END },
          assignment: { text: TASK, givenAt: Date.now() },
        },
      ],
      center: { contactPhone: '+96265550100', groupLink: 'https://example.com/center' },
    });
  });

  it('keeps two families of one section apart, in every answer', async () => {
    await held([
      [child, 'present'],
      [otherChild, 'present'],
    ]);
    await evaluate(child, 'SYNTHETIC-NOTE one');
    await evaluate(otherChild, 'SYNTHETIC-NOTE two');
    await assign(child, 'SYNTHETIC-TASK one');
    await assign(otherChild, 'SYNTHETIC-TASK two');
    for (const [as, who, mine, not, stranger] of [
      [token, child, 'one', 'two', otherChild],
      [otherToken, otherChild, 'two', 'one', child],
    ] as const) {
      const text = JSON.stringify([await children(as), await record(who, '', as)]);
      expect(text).toContain(`SYNTHETIC-NOTE ${mine}`);
      expect(text).toContain(`SYNTHETIC-TASK ${mine}`);
      expect(text).not.toContain(`SYNTHETIC-NOTE ${not}`);
      expect(text).not.toContain(`SYNTHETIC-TASK ${not}`);
      expect(text).not.toContain(stranger);
      expect(text.toLowerCase()).not.toContain('teacher');
    }
  });

  it('lists siblings in the order they were linked, and a child of both parents for both', async () => {
    const sister = await student([parent, otherParent], { gender: 'female' });
    expect((await children()).children.map(({ studentId, gender }) => [studentId, gender])).toEqual(
      [
        [child, 'male'],
        [sister, 'female'],
      ],
    );
    expect((await children(otherToken)).children.map(({ studentId }) => studentId)).toEqual([
      otherChild,
      sister,
    ]);
  });

  it('never lists a parent who was a student here as their own child', async () => {
    await db.commit([sql`INSERT INTO students (person_id, created_at) VALUES (${parent}, 1)`]);
    await link(parent, otherParent);
    expect((await only()).studentId).toBe(child);
  });

  it('gives a child with nothing yet, and a parent without children', async () => {
    const [lonely, as] = await family();
    expect((await children(as)).children).toEqual([]);
    await student([lonely], { enrolled: false });
    expect(await only(as)).toMatchObject({
      section: null,
      last: null,
      next: null,
      assignment: null,
    });
    expect((await children(as)).center).toEqual({ contactPhone: null, groupLink: null });
  });

  it('ends with the link, at the next request', async () => {
    await held([[child, 'present']]);
    expect((await record()).sessions).toHaveLength(1);
    await unlink(child, parent);
    expect((await children()).children).toEqual([]);
    expect((await askRecord()).status).toBe(404);
  });

  it('shows nobody who was erased', async () => {
    await db.commit([
      sql`UPDATE people SET status = 'anonymised', full_name = NULL, gender = NULL, erased_at = 1
          WHERE id = ${child}`,
    ]);
    expect((await children()).children).toEqual([]);
    expect((await askRecord()).status).toBe(404);
  });
});

describe('the next class', () => {
  const next = async () => (await only()).next;

  it('is the one of today until it ends, unless its attendance was sent', async () => {
    expect(await next()).toMatchObject({ heldOn: TODAY });
    vi.setSystemTime(centerTime(TODAY, END));
    expect(await next()).toMatchObject({ heldOn: day(2) });
    vi.setSystemTime(centerTime(TODAY, START + 20));
    await held([[child, 'present']]);
    expect(await next()).toMatchObject({ heldOn: day(2) });
  });

  it('passes over a closure and a cancelled class, and sees an extra one', async () => {
    vi.setSystemTime(centerTime(TODAY, END));
    await db.commit([
      sql`INSERT INTO center_closures (id, starts_on, ends_on, label, created_at)
          VALUES (${randomId()}, ${day(1)}, ${day(3)}, 'Synthetic', 1)`,
      sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${day(7)}, ${START}, ${END},
            'scheduled', 'cancelled', NULL, 1, 1)`,
    ]);
    expect(await next()).toMatchObject({ heldOn: day(9) });
    await db.commit([
      sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${day(5)}, 600, 660,
            'extra', 'open', NULL, 1, 1)`,
    ]);
    expect(await next()).toMatchObject({ heldOn: day(5), startsMinute: 600, endsMinute: 660 });
  });

  it('is in the new section after a transfer, and the old section counts until then', async () => {
    vi.setSystemTime(centerTime(TODAY, END));
    const other = await section([2], 600);
    await db.commit([
      sql`UPDATE enrollments SET ends_on = ${day(1)}, ended_at = 1 WHERE student_id = ${child}`,
    ]);
    await enrol(child, other, day(1));
    expect(await only()).toMatchObject({
      section: { name: `Synthetic ${sectionId}` },
      next: { sectionName: `Synthetic ${other}`, heldOn: day(1), startsMinute: 600 },
    });
    vi.setSystemTime(centerTime(day(1), 0));
    expect(await only()).toMatchObject({ section: { name: `Synthetic ${other}` } });
  });

  it('is none on the day the child leaves, and none before the day they start', async () => {
    vi.setSystemTime(centerTime(TODAY, END));
    await db.commit([
      sql`UPDATE enrollments SET ends_on = ${day(2)}, ended_at = 1 WHERE student_id = ${child}`,
    ]);
    expect(await only()).toMatchObject({ section: { name: `Synthetic ${sectionId}` }, next: null });
    await enrol(child, sectionId, day(3));
    expect(await next()).toMatchObject({ heldOn: day(7) });
  });

  it('is none once the child leaves', async () => {
    await db.commit([
      sql`UPDATE enrollments SET ends_on = ${day(-1)}, ended_at = 1 WHERE student_id = ${child}`,
    ]);
    expect(await only()).toMatchObject({ section: null, next: null });
  });
});

describe("a child's record", () => {
  it('comes 30 at a time, the newest first, with none lost or given twice', async () => {
    for (let n = 1; n <= 30; n += 1) await held([[child, 'present']], day(-n));
    const first = await record();
    expect(first.sessions).toHaveLength(30);
    expect(first.sessions[0]?.heldOn).toBe(day(-1));
    expect(first.next).toBeNull();
    // Two classes of one day, and a page that ends between them.
    await held([[child, 'absent']], TODAY);
    await held([[child, 'late']], TODAY, { start: 600 });
    const page = await record();
    expect(page.sessions.slice(0, 2).map(({ status }) => status)).toEqual(['absent', 'late']);
    const rest = await record(child, page.next ?? '');
    expect(rest).toMatchObject({ next: null });
    expect(rest.sessions.map(({ heldOn }) => heldOn)).toEqual([day(-29), day(-30)]);
    const all = [...page.sessions, ...rest.sessions].map(({ sessionId }) => sessionId);
    expect(new Set(all).size).toBe(32);
    await held([[child, 'late']], day(-28), { start: 600 });
    const between = await record();
    expect(between.sessions.at(-1)).toMatchObject({ heldOn: day(-28), startsMinute: START });
    const [after] = (await record(child, between.next ?? '')).sessions;
    expect(after).toMatchObject({ heldOn: day(-28), startsMinute: 600 });
  });

  it('keeps the classes of an earlier section, with its name', async () => {
    const other = await section([5]);
    const who = await student([parent], { enrolled: false });
    await enrol(who, other, day(-20), day(-10));
    await enrol(who, sectionId, day(-10));
    await held([[who, 'excused']], day(-15), { of: other });
    await held([[who, 'present']], day(-5));
    expect((await record(who)).sessions.map((one) => [one.sectionName, one.status])).toEqual([
      [`Synthetic ${sectionId}`, 'present'],
      [`Synthetic ${other}`, 'excused'],
    ]);
  });

  it('is the same 404 for the child of someone else, and for an ID that nobody has', async () => {
    const [foreign, missing] = [await askRecord(otherChild), await askRecord(randomId())];
    const body = async (answer: Response) => {
      const { requestId: _id, ...rest } = (await answer.json()) as Record<string, unknown>;
      return rest;
    };
    expect([foreign.status, missing.status]).toEqual([404, 404]);
    expect(await body(foreign)).toEqual(await body(missing));
  });

  it.each(['x', '2027-02-30-960', '2027-01-04', '2027-01-04-960-1'])(
    'refuses the cursor %s',
    async (before) => {
      expect((await askRecord(child, before)).status).toBe(400);
    },
  );

  it('still opens when a text cannot be read', async () => {
    await held([[child, 'present']]);
    await evaluate(child);
    await assign(child);
    const { app } = createFixture(undefined, [], {
      config: {
        ...fx.config,
        notesKeys: `other:${btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))}`,
      },
    });
    expect((await record(child, '', token, app)).sessions[0]?.evaluation).toMatchObject({
      memorization: 1,
      note: null,
      noteUnavailable: true,
    });
    expect((await children(token, app)).children[0]?.assignment).toMatchObject({ text: null });
  });

  it('gives nothing more once the link goes in the middle of a request', async () => {
    await held([[child, 'present']]);
    await evaluate(child);
    await assign(child);
    /** The link is gone right before the first query of this table. */
    const without = (table: string, back = false): App => {
      let pending = true;
      /** With `back`, the link returns right after that query, so only the query itself can notice. */
      const around = async <T>(text: string, run: () => Promise<T>): Promise<T> => {
        if (!pending || !text.includes(table)) return run();
        pending = false;
        await unlink(child, parent);
        const result = await run();
        if (back) await link(child, parent);
        return result;
      };
      const appDb: Database = {
        ...sharedDb,
        all: (statement, schema) => around(statement.text, () => sharedDb.all(statement, schema)),
        first: (statement, schema) =>
          around(statement.text, () => sharedDb.first(statement, schema)),
      };
      return createFixture(TEST_ACCOUNTS, [], { appDb, config: fx.config }).app;
    };
    expect((await record(child, '', token, without('FROM attendance'))).sessions).toEqual([]);
    await link(child, parent);
    const late = await record(child, '', token, without('FROM evaluations'));
    expect(late.sessions.map(({ evaluation }) => evaluation)).toEqual([null]);
    await link(child, parent);
    const view = await children(token, without('FROM assignments'));
    expect(view.children).toEqual([]);
    await link(child, parent);
    const again = await children(token, without('FROM assignments', true));
    expect(again.children.map(({ assignment }) => assignment)).toEqual([null]);
  });
});
