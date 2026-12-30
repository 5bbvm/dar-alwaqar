// A student's section through the real routes (T1.4, D-129), in workerd: enrolling, transferring and ending,
// each refusal also as a race. A race is made certain, not likely: the other write runs right before the
// guarded batch. Synthetic data only.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { erasureService, realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';

const fx = createFixture();
const TODAY = centerDate(Date.now());
const day = (offset: number) => addDays(TODAY, offset);

let personId = '';
let token = '';
const signIn = async () => {
  ({ personId } = await fx.account({ roles: ['admin'] }));
  token = await seedSession(fx.db, { personId, role: 'admin' });
};
beforeEach(signIn);
afterEach(() => {
  vi.useRealTimers();
});

type App = typeof fx.app;
/** An app that lets `before` happen right before its first batch: the other request that got there first. */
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
  return createFixture(TEST_ACCOUNTS, [], { appDb }).app;
};
const signOut = () => fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${personId}`);

const call = (method: string, path: string, body?: unknown, app: App = fx.app) =>
  send(app, `/api/admin/${path}`, { method, token, ...(body === undefined ? {} : { body }) });
const codeOf = async (response: Response) => ({
  status: response.status,
  code: ((await response.json()) as { code?: string }).code,
});
const refused = (status: number, code: string) => ({ status, code });

async function student(): Promise<string> {
  const id = randomId();
  await fx.db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, 'Synthetic Student', 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
  ]);
  return id;
}
async function section(): Promise<string> {
  const id = randomId();
  await fx.db.run(
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1, 1)`,
  );
  return id;
}
const archive = (id: string, app?: App) =>
  call('POST', `sections/${id}/archive`, { version: 1 }, app);

interface Options {
  readonly id?: string;
  readonly app?: App;
}
const enroll = (
  who: string,
  sectionId: string,
  startsOn = TODAY,
  { id = randomId(), app }: Options = {},
) => call('POST', `students/${who}/enrollments`, { enrollmentId: id, sectionId, startsOn }, app);
const transfer = (
  who: string,
  from: string,
  sectionId: string,
  startsOn = TODAY,
  { id = randomId(), app }: Options = {},
) =>
  call(
    'POST',
    `students/${who}/enrollments/${from}/transfer`,
    { enrollmentId: id, sectionId, startsOn },
    app,
  );
const end = (who: string, id: string, endsOn = day(1), app?: App) =>
  call('POST', `students/${who}/enrollments/${id}/end`, { endsOn }, app);
/** A student in a section since `startsOn`. */
async function enrolled(startsOn = TODAY, sectionId?: string) {
  const [who, id, at] = [await student(), randomId(), sectionId ?? (await section())];
  expect((await enroll(who, at, startsOn, { id })).status).toBe(204);
  return { who, id, at };
}
/** Each stay as `section from..to`, the first one first. */
const staysOf = async (who: string) =>
  (
    await fx.db.all(
      sql`SELECT section_id AS section, starts_on AS "from", ends_on AS "to",
                 (ended_at IS NULL) = (ends_on IS NULL) AS timed
          FROM enrollments WHERE student_id = ${who} ORDER BY starts_on, ends_on IS NULL, ends_on`,
      z.object({
        section: z.string(),
        from: z.string(),
        to: z.string().nullable(),
        timed: z.literal(1),
      }),
    )
  ).map((row) => `${row.section} ${row.from}..${row.to ?? ''}`);
const auditOf = async (who: string) =>
  (
    await fx.db.all(
      sql`SELECT action, details, actor_id AS actor FROM audit_log
          WHERE subject_id = ${who} AND action LIKE 'enrollment.%' ORDER BY id`,
      z.object({ action: z.string(), details: z.string(), actor: z.string() }),
    )
  ).map(({ action, details, actor }) => {
    expect(actor).toBe(personId);
    return [action, JSON.parse(details)];
  });

describe('enrolling', () => {
  it('puts a student in a section from today or up to 30 days back, and records the section and the day', async () => {
    for (const startsOn of [TODAY, day(-30)]) {
      const { who, at } = await enrolled(startsOn);
      expect(await staysOf(who)).toEqual([`${at} ${startsOn}..`]);
      expect(await auditOf(who)).toEqual([['enrollment.started', { sectionId: at, startsOn }]]);
    }
  });

  it('refuses a day too far back, a later day, and a day that does not exist', async () => {
    const [who, at] = [await student(), await section()];
    for (const startsOn of [day(-31), day(1)]) {
      const answer = await enroll(who, at, startsOn);
      expect(answer.status).toBe(422);
      expect(await answer.json()).toMatchObject({ issues: [{ path: 'startsOn' }] });
    }
    expect((await enroll(who, at, '2027-02-30')).status).toBe(400);
    expect(await staysOf(who)).toEqual([]);
  });

  it('takes the days of a mistake that was closed with no days', async () => {
    const { who, id, at } = await enrolled();
    expect((await end(who, id, TODAY)).status).toBe(204);
    expect((await enroll(who, at, day(-5))).status).toBe(204);
    expect(await staysOf(who)).toEqual([`${at} ${day(-5)}..`, `${at} ${TODAY}..${TODAY}`]);
  });

  it('refuses one new ID that is used for two children at once', async () => {
    const [one, two, at, id] = [await student(), await student(), await section(), randomId()];
    const app = racingApp(() => enroll(one, at, TODAY, { id }));
    expect(await codeOf(await enroll(two, at, TODAY, { id, app }))).toEqual(
      refused(409, 'already_exists'),
    );
    const three = await enrolled();
    const [four, next] = [await student(), randomId()];
    const again = racingApp(() => enroll(four, at, TODAY, { id: next }));
    expect(
      await codeOf(await transfer(three.who, three.id, at, TODAY, { id: next, app: again })),
    ).toEqual(refused(409, 'already_exists'));
    expect(await staysOf(three.who)).toEqual([`${three.at} ${TODAY}..`]);
  });

  it('counts the days at the center, not in UTC', async () => {
    // 01:30 on the 4th in Amman; still the 3rd in UTC.
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2027, 0, 3, 22, 30) });
    await signIn();
    const [who, at] = [await student(), await section()];
    expect((await enroll(who, at, '2027-01-05')).status).toBe(422);
    expect((await enroll(who, at, '2027-01-04')).status).toBe(204);
  });

  it('refuses a second section, and days that belong to an earlier one', async () => {
    const { who, id, at } = await enrolled(day(-20));
    const other = await section();
    const taken = refused(409, 'enrollment_overlap');
    expect(await codeOf(await enroll(who, other))).toEqual(taken);
    expect((await end(who, id, day(-5))).status).toBe(204);
    expect(await codeOf(await enroll(who, other, day(-6)))).toEqual(taken);
    expect(await codeOf(await enroll(who, other, day(-25)))).toEqual(taken);
    expect((await enroll(who, other, day(-5))).status).toBe(204);
    expect(await staysOf(who)).toEqual([`${at} ${day(-20)}..${day(-5)}`, `${other} ${day(-5)}..`]);
  });

  it('refuses a repeated request, an archived or unknown section, and someone who is no student', async () => {
    const { who, id } = await enrolled();
    const repeated = refused(409, 'already_exists');
    expect(await codeOf(await enroll(who, await section(), TODAY, { id }))).toEqual(repeated);
    // The same ID for another child does not reach that child either.
    expect(await codeOf(await enroll(await student(), await section(), TODAY, { id }))).toEqual(
      repeated,
    );
    const closed = await section();
    expect((await archive(closed)).status).toBe(204);
    const free = await student();
    for (const at of [closed, randomId()]) {
      expect(await codeOf(await enroll(free, at))).toEqual(refused(409, 'section_unavailable'));
    }
    const teacher = (await fx.account({ roles: ['teacher'] })).personId;
    for (const nobody of [teacher, randomId()]) {
      expect(await codeOf(await enroll(nobody, await section()))).toEqual(
        refused(404, 'not_found'),
      );
    }
    expect(await staysOf(free)).toEqual([]);
  });

  it('keeps one section when two admins enrol the child at once', async () => {
    const [who, one, two] = [await student(), await section(), await section()];
    const app = racingApp(() => enroll(who, one));
    expect(await codeOf(await enroll(who, two, TODAY, { app }))).toEqual(
      refused(409, 'enrollment_overlap'),
    );
    expect(await staysOf(who)).toEqual([`${one} ${TODAY}..`]);
    expect(await auditOf(who)).toHaveLength(1);
  });

  it('writes nothing when the child is erased in the meantime', async () => {
    const [who, at] = [await student(), await section()];
    const app = racingApp(() =>
      erasureService(realParticipants).run({ personId: who, mode: 'anonymise', actorId: null }),
    );
    expect(await codeOf(await enroll(who, at, TODAY, { app }))).toEqual(refused(404, 'not_found'));
    expect(await staysOf(who)).toEqual([]);
  });
});

describe('transferring', () => {
  it('ends one section and starts the next on the same day', async () => {
    const { who, id, at } = await enrolled(day(-10));
    const [next, last] = [await section(), await section()];
    const second = randomId();
    expect((await transfer(who, id, next, day(-3), { id: second })).status).toBe(204);
    expect((await transfer(who, second, last, day(1))).status).toBe(204);
    expect(await staysOf(who)).toEqual([
      `${at} ${day(-10)}..${day(-3)}`,
      `${next} ${day(-3)}..${day(1)}`,
      `${last} ${day(1)}..`,
    ]);
    expect((await auditOf(who)).slice(1)).toEqual([
      ['enrollment.transferred', { fromSectionId: at, sectionId: next, startsOn: day(-3) }],
      ['enrollment.transferred', { fromSectionId: next, sectionId: last, startsOn: day(1) }],
    ]);
  });

  it('closes a mistake of the same day with no days, also when it starts tomorrow', async () => {
    const { who, id, at } = await enrolled();
    const [wrong, right] = [await section(), await section()];
    const [first, second] = [randomId(), randomId()];
    expect((await transfer(who, id, wrong, day(1), { id: first })).status).toBe(204);
    expect((await transfer(who, first, right, day(1), { id: second })).status).toBe(204);
    expect(await staysOf(who)).toEqual([
      `${at} ${TODAY}..${day(1)}`,
      `${wrong} ${day(1)}..${day(1)}`,
      `${right} ${day(1)}..`,
    ]);
  });

  it('refuses a day before the first one, too far back, or after tomorrow', async () => {
    const { who, id } = await enrolled(day(-3));
    const long = await enrolled(day(-30));
    await sharedDb.commit([
      sql`DELETE FROM enrollments WHERE id = ${long.id}`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
          VALUES (${long.id}, ${long.who}, ${long.at}, ${day(-200)}, 1)`,
    ]);
    const next = await section();
    for (const [child, from, startsOn] of [
      [who, id, day(-4)],
      [who, id, day(2)],
      [long.who, long.id, day(-31)],
    ] as const) {
      const answer = await transfer(child, from, next, startsOn);
      expect(answer.status, startsOn).toBe(422);
      expect(await answer.json()).toMatchObject({ issues: [{ path: 'startsOn' }] });
    }
    expect((await transfer(who, id, next, day(-3))).status).toBe(204);
  });

  it('refuses the same section, a closed one, a repeated request and another child’s enrolment', async () => {
    const { who, id, at } = await enrolled();
    const [next, closed, second] = [await section(), await section(), randomId()];
    await archive(closed);
    for (const target of [at, closed, randomId()]) {
      expect(await codeOf(await transfer(who, id, target))).toEqual(
        refused(409, 'section_unavailable'),
      );
    }
    expect(await codeOf(await transfer(await student(), id, next))).toEqual(
      refused(404, 'not_found'),
    );
    expect(await codeOf(await transfer(who, randomId(), next))).toEqual(refused(404, 'not_found'));
    expect((await transfer(who, id, next, TODAY, { id: second })).status).toBe(204);
    expect(await codeOf(await transfer(who, id, next, TODAY, { id: second }))).toEqual(
      refused(409, 'already_exists'),
    );
    expect(await codeOf(await transfer(who, id, next))).toEqual(refused(409, 'stale_version'));
    expect(await staysOf(who)).toHaveLength(2);
  });

  it('writes nothing when another admin ended or transferred it first, or archived the new section', async () => {
    const [one, two] = [await enrolled(), await enrolled()];
    const [next, other] = [await section(), await section()];
    const ended = racingApp(() => end(one.who, one.id));
    expect(await codeOf(await transfer(one.who, one.id, next, TODAY, { app: ended }))).toEqual(
      refused(409, 'stale_version'),
    );
    expect(await staysOf(one.who)).toEqual([`${one.at} ${TODAY}..${day(1)}`]);
    const moved = racingApp(() => transfer(two.who, two.id, other));
    expect(await codeOf(await transfer(two.who, two.id, next, TODAY, { app: moved }))).toEqual(
      refused(409, 'stale_version'),
    );
    const three = await enrolled();
    const archived = racingApp(() => archive(next));
    expect(
      await codeOf(await transfer(three.who, three.id, next, TODAY, { app: archived })),
    ).toEqual(refused(409, 'section_unavailable'));
    expect(await staysOf(three.who)).toEqual([`${three.at} ${TODAY}..`]);
  });
});

describe('ending', () => {
  it('keeps the history, and records the section and the day', async () => {
    const { who, id, at } = await enrolled(day(-10));
    expect((await end(who, id, day(1))).status).toBe(204);
    expect(await staysOf(who)).toEqual([`${at} ${day(-10)}..${day(1)}`]);
    expect((await auditOf(who))[1]).toEqual([
      'enrollment.ended',
      { sectionId: at, endsOn: day(1) },
    ]);
    // A repeated request, or one from an old page, changes nothing.
    expect(await codeOf(await end(who, id, TODAY))).toEqual(refused(409, 'stale_version'));
    expect(await staysOf(who)).toEqual([`${at} ${day(-10)}..${day(1)}`]);
  });

  it('refuses a day before the first one or after tomorrow, and another child’s enrolment', async () => {
    const { who, id, at } = await enrolled(day(-3));
    for (const endsOn of [day(-4), day(2)]) {
      const answer = await end(who, id, endsOn);
      expect(answer.status).toBe(422);
      expect(await answer.json()).toMatchObject({ issues: [{ path: 'endsOn' }] });
    }
    expect(await codeOf(await end(await student(), id))).toEqual(refused(404, 'not_found'));
    // On the first day itself: a mistake, closed with no days.
    expect((await end(who, id, day(-3))).status).toBe(204);
    expect((await enroll(who, at, day(-3))).status).toBe(204);
  });

  it('writes nothing when another admin transferred the child first', async () => {
    const { who, id, at } = await enrolled();
    const next = await section();
    const app = racingApp(() => transfer(who, id, next));
    expect(await codeOf(await end(who, id, day(1), app))).toEqual(refused(409, 'stale_version'));
    expect(await staysOf(who)).toEqual([`${at} ${TODAY}..${TODAY}`, `${next} ${TODAY}..`]);
  });
});

describe('every change', () => {
  it('writes nothing when the caller is signed out in the meantime', async () => {
    const { who, id, at } = await enrolled();
    const [free, next] = [await student(), await section()];
    const app = () => racingApp(signOut);
    const again = async () => {
      token = await seedSession(fx.db, { personId, role: 'admin' });
    };
    expect((await enroll(free, next, TODAY, { app: app() })).status).toBe(401);
    await again();
    expect((await transfer(who, id, next, TODAY, { app: app() })).status).toBe(401);
    await again();
    expect((await end(who, id, day(1), app())).status).toBe(401);
    expect(await staysOf(free)).toEqual([]);
    expect(await staysOf(who)).toEqual([`${at} ${TODAY}..`]);
    expect(await auditOf(who)).toHaveLength(1);
  });
});

describe('a new student with a section', () => {
  const create = (sectionId: string, startsOn = TODAY, rest: object = {}, app?: App) => {
    const id = randomId();
    const body = {
      personId: id,
      fullName: 'Synthetic Student',
      gender: 'male',
      enrollment: { sectionId, startsOn },
      ...rest,
    };
    return call('POST', 'students', body, app).then((answer) => ({ id, answer, body }));
  };
  const exists = async (id: string) => (await call('GET', `people/${id}`)).status === 200;

  it('is created in it, in the same step', async () => {
    const at = await section();
    const { id, answer, body } = await create(at, day(-2));
    expect(answer.status).toBe(201);
    expect(await staysOf(id)).toEqual([`${at} ${day(-2)}..`]);
    expect(await auditOf(id)).toEqual([
      ['enrollment.started', { sectionId: at, startsOn: day(-2) }],
    ]);
    // A repeat, also with another section, changes nothing.
    const other = { sectionId: await section(), startsOn: TODAY };
    expect(await codeOf(await call('POST', 'students', { ...body, enrollment: other }))).toEqual(
      refused(409, 'already_exists'),
    );
    expect(await staysOf(id)).toHaveLength(1);
  });

  it('is not created at all with a wrong day or a section nobody can join', async () => {
    const wrong = await create(await section(), day(1));
    expect(wrong.answer.status).toBe(422);
    expect(await wrong.answer.json()).toMatchObject({ issues: [{ path: 'enrollment.startsOn' }] });
    const missing = await create(randomId());
    expect(await codeOf(missing.answer)).toEqual(refused(409, 'section_unavailable'));
    const at = await section();
    const raced = await create(
      at,
      TODAY,
      {},
      racingApp(() => archive(at)),
    );
    expect(await codeOf(raced.answer)).toEqual(refused(409, 'section_unavailable'));
    // The section is fine and the parent is not: the answer names the parent.
    const orphan = await create(await section(), TODAY, { guardianIds: [randomId()] });
    expect(await codeOf(orphan.answer)).toEqual(refused(409, 'guardian_unavailable'));
    for (const { id } of [wrong, missing, raced, orphan]) expect(await exists(id)).toBe(false);
  });

  it('never takes the ID of someone erased', async () => {
    const erased = await student();
    await erasureService(realParticipants).run({
      personId: erased,
      mode: 'anonymise',
      actorId: null,
    });
    const { answer } = await create(await section(), TODAY, { personId: erased });
    expect(await codeOf(answer)).toEqual(refused(409, 'already_exists'));
  });
});

describe('archiving a section', () => {
  it('is refused while a student is in it or about to be, also when they join at that moment', async () => {
    const { who, id, at } = await enrolled();
    const next = await section();
    const inUse = refused(409, 'section_in_use');
    expect(await codeOf(await archive(at))).toEqual(inUse);
    expect((await transfer(who, id, next, day(1))).status).toBe(204);
    expect(await codeOf(await archive(next))).toEqual(inUse);
    // The last day may still be running: the stay has its end already.
    expect((await archive(at)).status).toBe(204);
    const [late, free] = [await section(), await student()];
    expect(
      await codeOf(
        await archive(
          late,
          racingApp(() => enroll(free, late)),
        ),
      ),
    ).toEqual(inUse);
    expect(await staysOf(free)).toEqual([`${late} ${TODAY}..`]);
  });

  it('wins when it comes first: the child is not enrolled', async () => {
    const [who, at] = [await student(), await section()];
    const app = racingApp(() => archive(at));
    expect(await codeOf(await enroll(who, at, TODAY, { app }))).toEqual(
      refused(409, 'section_unavailable'),
    );
    expect(await staysOf(who)).toEqual([]);
  });
});

describe('erasing a student', () => {
  it('ends the open enrolment and keeps the past ones, or removes them all', async () => {
    const [kept, removed, ahead] = [
      await enrolled(day(-9)),
      await enrolled(day(-9)),
      await enrolled(),
    ];
    const next = await section();
    for (const { who, id } of [kept, removed]) {
      expect((await transfer(who, id, next, day(-4))).status).toBe(204);
    }
    expect((await transfer(ahead.who, ahead.id, next, day(1))).status).toBe(204);
    const { run } = erasureService(realParticipants);
    await run({ personId: kept.who, mode: 'anonymise', actorId: null });
    await run({ personId: ahead.who, mode: 'anonymise', actorId: null });
    await run({ personId: removed.who, mode: 'hard_delete', actorId: null });
    expect(await staysOf(kept.who)).toEqual([
      `${kept.at} ${day(-9)}..${day(-4)}`,
      `${next} ${day(-4)}..${TODAY}`,
    ]);
    // One that had not begun ends on its first day, so it covers none.
    expect((await staysOf(ahead.who))[1]).toBe(`${next} ${day(1)}..${day(1)}`);
    expect(await staysOf(removed.who)).toEqual([]);
    expect((await archive(next)).status).toBe(204);
  });
});

describe('the database', () => {
  const insert = (who: string, at: string, from: string, to: string | null, id = randomId()) =>
    fx.db.run(
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${id}, ${who}, ${at}, ${from}, ${to}, 1, ${to === null ? null : 1})`,
    );

  it('refuses two sections on one day from any statement, and lets a stay of no days pass', async () => {
    const [who, at] = [await student(), await section()];
    await insert(who, at, '2027-01-10', '2027-01-20');
    for (const [from, to] of [
      ['2027-01-19', null],
      ['2027-01-01', null],
      ['2027-01-01', '2027-01-11'],
      ['2027-01-12', '2027-01-13'],
    ] as const) {
      await expect(insert(who, at, from, to), from).rejects.toThrow('enrollments overlap');
    }
    await insert(who, at, '2027-01-15', '2027-01-15');
    await insert(who, at, '2027-01-01', '2027-01-10');
    await insert(who, at, '2027-01-20', null);
    await expect(insert(who, at, '2027-03-01', null)).rejects.toThrow('enrollments overlap');
    await insert(await student(), at, '2027-01-10', null);
  });

  it('refuses days that do not exist, an end before the start, and an end without its time', async () => {
    const [who, at] = [await student(), await section()];
    await expect(insert(who, at, '2027-02-30', null)).rejects.toThrow('CHECK');
    await expect(insert(who, at, '2027-02-01', 'soon')).rejects.toThrow('CHECK');
    await expect(insert(who, at, '2027-02-02', '2027-02-01')).rejects.toThrow('CHECK');
    await insert(who, at, '2027-02-01', null);
    await expect(
      fx.db.run(sql`UPDATE enrollments SET ends_on = '2027-02-03' WHERE student_id = ${who}`),
    ).rejects.toThrow('CHECK');
  });

  it('never lets a row change except to end it, once', async () => {
    const [who, other, at, next, id] = [
      await student(),
      await student(),
      await section(),
      await section(),
      randomId(),
    ];
    await insert(who, at, '2027-01-10', null, id);
    const END = sql`ends_on = '2027-01-20', ended_at = 2`;
    const update = (set: typeof END) =>
      fx.db.run(sql`UPDATE enrollments SET ${set} WHERE id = ${id}`);
    for (const set of [
      sql`starts_on = '2027-01-09'`,
      sql`created_at = 2, ${END}`,
      sql`section_id = ${next}, ${END}`,
      sql`student_id = ${other}, ${END}`,
      sql`starts_on = '2027-01-09', ${END}`,
      sql`id = ${randomId()}, ${END}`,
    ]) {
      await expect(update(set)).rejects.toThrow('enrollments are only ended');
    }
    await update(END);
    for (const set of [sql`ends_on = '2027-01-21'`, sql`ends_on = NULL, ended_at = NULL`]) {
      await expect(update(set)).rejects.toThrow('enrollments are only ended');
    }
  });
});

describe('what the admins read', () => {
  const sectionPage = async (at: string) =>
    (await (await call('GET', `sections/${at}`)).json()) as { students: unknown[] };
  const countOf = async (at: string) =>
    (
      (await (await call('GET', 'sections')).json()) as {
        sections: { sectionId: string; students: number }[];
      }
    ).sections.find(({ sectionId }) => sectionId === at)?.students;

  it('shows a student once after a transfer that was called off by another one back', async () => {
    const { who, id, at } = await enrolled(day(-5));
    const wrong = randomId();
    expect((await transfer(who, id, await section(), day(1), { id: wrong })).status).toBe(204);
    expect((await transfer(who, wrong, at, day(1))).status).toBe(204);
    expect((await sectionPage(at)).students).toEqual([
      { personId: who, fullName: 'Synthetic Student', startsOn: day(-5), endsOn: null },
    ]);
    expect(await countOf(at)).toBe(1);
  });

  it('counts nobody who was erased, also on their last day', async () => {
    const { who, id, at } = await enrolled(day(-5));
    expect((await end(who, id)).status).toBe(204);
    expect(await countOf(at)).toBe(1);
    await erasureService(realParticipants).run({ personId: who, mode: 'anonymise', actorId: null });
    expect(await countOf(at)).toBe(0);
    expect((await sectionPage(at)).students).toEqual([]);
  });

  it('shows today’s section, who is in each one, and a student’s history', async () => {
    const { who, id, at } = await enrolled(day(-5));
    const [next, second] = [await section(), randomId()];
    const alone = await student();
    expect((await transfer(who, id, next, day(1), { id: second })).status).toBe(204);
    const read = async (path: string, body?: unknown) =>
      (await call(body === undefined ? 'GET' : 'POST', path, body)).json();
    const search = { list: 'students', search: '', awaitingFirstSignIn: false, offset: 0 };
    const rows = async (rest: object = {}) =>
      (
        (await read('people/search', { ...search, ...rest })) as {
          people: { personId: string; section: string | null }[];
        }
      ).people;
    // Only these two: the others of this file are out of the way.
    await fx.db.run(
      sql`UPDATE people SET full_name = ${`Synthetic ${who}`} WHERE id IN (${who}, ${alone})`,
    );
    const mine = { search: `Synthetic ${who}` };
    const bySection = new Map((await rows(mine)).map((row) => [row.personId, row.section]));
    expect(bySection).toEqual(
      new Map([
        [who, `Synthetic ${at}`],
        [alone, null],
      ]),
    );
    const without = await rows({ ...mine, withoutSection: true });
    expect(without.map((row) => row.personId)).toEqual([alone]);

    const { sections } = (await read('sections')) as {
      sections: { sectionId: string; students: number }[];
    };
    const count = (wanted: string) =>
      sections.find(({ sectionId }) => sectionId === wanted)?.students;
    expect([count(at), count(next)]).toEqual([1, 0]);
    const seen = { personId: who, fullName: `Synthetic ${who}` };
    expect(await read(`sections/${at}`)).toMatchObject({
      students: [{ ...seen, startsOn: day(-5), endsOn: day(1) }],
    });
    expect(await read(`sections/${next}`)).toMatchObject({
      students: [{ ...seen, startsOn: day(1), endsOn: null }],
    });

    const past = {
      enrollmentId: id,
      sectionId: at,
      sectionName: `Synthetic ${at}`,
      startsOn: day(-5),
      endsOn: day(1),
    };
    const open = {
      enrollmentId: second,
      sectionId: next,
      sectionName: `Synthetic ${next}`,
      startsOn: day(1),
      endsOn: null,
    };
    expect(await read(`people/${who}`)).toMatchObject({ enrollments: [open, past] });
    // A mistake that covered no day is not part of the history.
    expect((await end(who, second, day(1))).status).toBe(204);
    expect(await read(`people/${who}`)).toMatchObject({ enrollments: [past] });
  });
});
