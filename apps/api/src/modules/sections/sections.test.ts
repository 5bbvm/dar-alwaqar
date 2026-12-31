// The sections through the real routes (T1.2), in workerd: names, schedules, teachers and archiving, each
// refusal also as a race. A race is made certain, not likely: the other write runs right before the guarded
// batch. Synthetic data only.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { erasureService, realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import type { ClashResult, Slot } from './model.ts';

/** What the directory serves for one section. */
interface SectionPage {
  readonly status: string;
  readonly version: number;
  readonly teachers: readonly { readonly personId: string }[];
  readonly timetable: unknown;
}

const fx = createFixture();
const TODAY = centerDate(Date.now());
const day = (offset: number) => addDays(TODAY, offset);
const FOUR: Slot = { weekday: 0, startsMinute: 960, endsMinute: 1050 };
const FIVE: Slot = { weekday: 0, startsMinute: 1020, endsMinute: 1100 };

let personId = '';
let token = '';
beforeEach(async () => {
  ({ personId } = await fx.account({ roles: ['admin'] }));
  token = await seedSession(fx.db, { personId, role: 'admin' });
});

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

type App = typeof fx.app;
const call = (method: string, path: string, body?: unknown, app: App = fx.app) =>
  send(app, `/api/admin/${path}`, { method, token, ...(body === undefined ? {} : { body }) });
const codeOf = async (response: Response) => ({
  status: response.status,
  code: ((await response.json()) as { code?: string }).code,
});
const refused = (status: number, code: string) => ({ status, code });

const nameOf = (id: string) => `Synthetic ${id}`;
const fields = (name: string) => ({ name, gender: 'male', groupLink: null });
async function section(): Promise<string> {
  const id = randomId();
  const made = await call('POST', 'sections', { sectionId: id, ...fields(nameOf(id)) });
  expect(made.status).toBe(204);
  return id;
}
const teacher = async (status?: 'disabled') =>
  (await fx.account({ roles: ['teacher', 'parent'], ...(status && { status }) })).personId;
const page = async (id: string): Promise<SectionPage> =>
  (await (await call('GET', `sections/${id}`)).json()) as SectionPage;

async function schedule(
  id: string,
  from: string,
  slots: readonly Slot[],
  options: { version?: number; acceptClashes?: boolean; app?: App } = {},
) {
  const { version = (await page(id)).version, acceptClashes = false, app } = options;
  return call('PUT', `sections/${id}/schedule`, { version, from, slots, acceptClashes }, app);
}
const assign = (id: string, who: string, acceptClashes = false, app?: App) =>
  call('PUT', `sections/${id}/teachers/${who}`, { acceptClashes }, app);
const remove = (id: string, who: string, app?: App) =>
  call('DELETE', `sections/${id}/teachers/${who}`, undefined, app);
const archive = async (id: string, version?: number, app?: App) =>
  call('POST', `sections/${id}/archive`, { version: version ?? (await page(id)).version }, app);
const revokeTeacher = (who: string, app?: App) =>
  call('DELETE', `accounts/${who}/roles/teacher`, undefined, app);

const Row = z.object({
  weekday: z.number(),
  starts: z.number(),
  from: z.string(),
  to: z.string().nullable(),
});
/** The stored rows, as `weekday start from..to`. */
const rowsOf = async (id: string) =>
  (
    await fx.db.all(
      sql`SELECT weekday, starts_minute AS starts, valid_from AS "from", valid_to AS "to"
          FROM section_schedule WHERE section_id = ${id} ORDER BY valid_from, weekday, starts_minute`,
      Row,
    )
  ).map((row) => `${row.weekday} ${row.starts} ${row.from}..${row.to ?? ''}`);
const auditOf = async (id: string) =>
  (
    await fx.db.all(
      sql`SELECT action, details, actor_id AS actor, subject_type AS type FROM audit_log
          WHERE subject_id = ${id} ORDER BY id`,
      z.object({ action: z.string(), details: z.string(), actor: z.string(), type: z.string() }),
    )
  ).map(({ action, details, actor, type }) => {
    expect({ actor, type }).toEqual({ actor: personId, type: 'section' });
    return `${action} ${details}`;
  });
/** Makes the section's first schedule begin some days ago, as time would. */
const backdate = (id: string, days: number) =>
  fx.db.run(sql`UPDATE section_schedule SET valid_from = ${day(-days)} WHERE section_id = ${id}`);

describe('creating and correcting a section', () => {
  it('stores the name in one form and the link as it is opened, with no schedule and no teacher', async () => {
    const id = randomId();
    const made = await call('POST', 'sections', {
      sectionId: id,
      name: `  Synthetic   ${id} `,
      gender: 'female',
      groupLink: 'https://EXAMPLE.com/g',
    });
    expect(made.status).toBe(204);
    expect(await page(id)).toEqual({
      sectionId: id,
      name: nameOf(id),
      gender: 'female',
      groupLink: 'https://example.com/g',
      status: 'active',
      version: 1,
      timetable: { current: [], upcoming: null, earliestStart: TODAY },
      teachers: [],
      students: [],
    });
    expect(await auditOf(id)).toEqual(['section.created {}']);
  });

  it('refuses a repeated request, a bad name and a bad link, and writes nothing', async () => {
    const id = await section();
    const again = await call('POST', 'sections', { sectionId: id, ...fields('Synthetic Other') });
    expect(await codeOf(again)).toEqual(refused(409, 'already_exists'));
    for (const bad of [
      { name: '   ' },
      { name: 'Synthetic\u202e' },
      { groupLink: 'http://example.com' },
      { groupLink: 'javascript:alert(1)' },
    ]) {
      const sectionId = randomId();
      const answer = await call('POST', 'sections', {
        sectionId,
        ...fields(nameOf(sectionId)),
        ...bad,
      });
      expect(await codeOf(answer), JSON.stringify(bad)).toEqual(refused(422, 'validation_failed'));
      expect((await call('GET', `sections/${sectionId}`)).status).toBe(404);
    }
  });

  it('gives a name to one active section only, also when two are saved at once', async () => {
    const first = await section();
    const taken = () =>
      call('POST', 'sections', { sectionId: randomId(), ...fields(nameOf(first)) });
    expect(await codeOf(await taken())).toEqual(refused(409, 'name_taken'));
    const second = await section();
    const rename = { ...fields(nameOf(first)), version: 1 };
    expect(await codeOf(await call('PUT', `sections/${second}`, rename))).toEqual(
      refused(409, 'name_taken'),
    );

    const [a, b, shared] = [randomId(), randomId(), nameOf(randomId())];
    const app = racingApp(() => call('POST', 'sections', { sectionId: a, ...fields(shared) }));
    const late = await call('POST', 'sections', { sectionId: b, ...fields(shared) }, app);
    expect(await codeOf(late)).toEqual(refused(409, 'name_taken'));
    expect((await call('GET', `sections/${a}`)).status).toBe(200);

    await archive(first);
    expect((await taken()).status).toBe(204);
  });

  it('saves a correction from the version the admin saw, and says which fields', async () => {
    const id = await section();
    const save = (change: object, version: number, app?: App) =>
      call('PUT', `sections/${id}`, { ...fields(nameOf(id)), ...change, version }, app);
    expect((await save({}, 1)).status).toBe(204);
    expect((await page(id)).version).toBe(1);
    expect((await save({ gender: 'female', groupLink: 'https://example.com/' }, 1)).status).toBe(
      204,
    );
    expect(await codeOf(await save({ gender: 'male' }, 1))).toEqual(refused(409, 'stale_version'));
    const app = racingApp(() => save({ gender: 'male' }, 2));
    expect(await codeOf(await save({ groupLink: null }, 2, app))).toEqual(
      refused(409, 'stale_version'),
    );
    expect(await page(id)).toMatchObject({
      version: 3,
      gender: 'male',
      groupLink: null,
    });
    expect(await auditOf(id)).toEqual([
      'section.created {}',
      'section.updated {"fields":["gender","groupLink"]}',
      'section.updated {"fields":["gender","groupLink"]}',
    ]);
  });

  it('makes one section of two identical requests at once', async () => {
    const id = randomId();
    const make = (app?: App) =>
      call('POST', 'sections', { sectionId: id, ...fields(nameOf(id)) }, app);
    expect(await codeOf(await make(racingApp(() => make())))).toEqual(
      refused(409, 'already_exists'),
    );
    expect(await auditOf(id)).toEqual(['section.created {}']);
  });

  it('limits a name to 80 characters, also when its one form is longer than what was sent', async () => {
    const id = randomId();
    const make = (name: string) => call('POST', 'sections', { sectionId: id, ...fields(name) });
    expect((await make('x'.repeat(81))).status).toBe(400);
    // One letter that becomes two when it is normalised (U+0958).
    expect(await codeOf(await make('\u0958'.repeat(41)))).toEqual(
      refused(422, 'validation_failed'),
    );
    expect((await make('\u0958'.repeat(40))).status).toBe(204);
  });
});

it('writes nothing for an admin whose session ended meanwhile, whatever they change', async () => {
  const [id, teaching, waiting] = [await section(), await teacher(), await teacher()];
  await assign(id, teaching);
  const made = randomId();
  const stateOf = async () => [
    await fx.db.all(sql`SELECT version, status FROM sections WHERE id = ${id}`, z.unknown()),
    await fx.db.all(
      sql`SELECT teacher_id FROM section_teachers WHERE section_id = ${id}`,
      z.unknown(),
    ),
    await rowsOf(id),
    await fx.db.all(sql`SELECT id FROM sections WHERE id = ${made}`, z.unknown()),
    (await auditOf(id)).length,
  ];
  const before = await stateOf();
  const changes: Record<string, (app: App) => Promise<Response>> = {
    create: (app) => call('POST', 'sections', { sectionId: made, ...fields(nameOf(made)) }, app),
    correct: (app) =>
      call('PUT', `sections/${id}`, { ...fields('Synthetic Late'), version: 2 }, app),
    schedule: (app) => schedule(id, day(1), [FOUR], { version: 2, app }),
    assign: (app) => assign(id, waiting, false, app),
    remove: (app) => remove(id, teaching, app),
    archive: (app) => archive(id, 2, app),
  };
  for (const [name, change] of Object.entries(changes)) {
    token = await seedSession(fx.db, { personId, role: 'admin' });
    const app = racingApp(() => fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${personId}`));
    expect(await codeOf(await change(app)), name).toEqual(refused(401, 'unauthenticated'));
    expect(await stateOf(), name).toEqual(before);
  }
});

describe('the weekly schedule', () => {
  it('may start today the first time, and every later edit from tomorrow', async () => {
    const id = await section();
    expect(await codeOf(await schedule(id, day(-1), [FOUR]))).toEqual(
      refused(409, 'stale_version'),
    );
    expect(await codeOf(await schedule(id, day(367), [FOUR]))).toEqual(
      refused(422, 'validation_failed'),
    );
    expect(await (await schedule(id, TODAY, [FOUR])).json()).toEqual({
      saved: true,
      clashes: [],
      voided: [],
    });
    expect((await page(id)).timetable).toEqual({
      current: [FOUR],
      upcoming: null,
      earliestStart: day(1),
    });
    expect(await codeOf(await schedule(id, TODAY, [FIVE]))).toEqual(refused(409, 'stale_version'));
    expect((await schedule(id, day(1), [FIVE])).status).toBe(200);
    expect((await page(id)).timetable).toEqual({
      current: [FOUR],
      upcoming: { from: day(1), slots: [FIVE] },
      earliestStart: day(1),
    });
    expect(await auditOf(id)).toEqual([
      'section.created {}',
      'section.schedule_changed {}',
      'section.schedule_changed {}',
    ]);
  });

  it('never rewrites what was in force, and a new edit replaces one not started, later or earlier', async () => {
    const id = await section();
    await schedule(id, TODAY, [FOUR]);
    await backdate(id, 30);
    const past = `0 960 ${day(-30)}`;
    await schedule(id, day(3), [FIVE]);
    expect(await rowsOf(id)).toEqual([`${past}..${day(3)}`, `0 1020 ${day(3)}..`]);
    // Also one that starts tomorrow. Later: the old hours last until then.
    await schedule(id, day(1), [FIVE]);
    await schedule(id, day(9), [FIVE]);
    expect(await rowsOf(id)).toEqual([`${past}..${day(9)}`, `0 1020 ${day(9)}..`]);
    await schedule(id, day(1), [FOUR, { ...FOUR, weekday: 2 }]);
    expect(await rowsOf(id)).toEqual([
      `${past}..${day(1)}`,
      `0 960 ${day(1)}..`,
      `2 960 ${day(1)}..`,
    ]);
  });

  it('leaves a schedule that already ended as it is', async () => {
    const id = await section();
    await schedule(id, TODAY, [FOUR]);
    await fx.db.run(
      sql`UPDATE section_schedule SET valid_from = ${day(-30)}, valid_to = ${day(-10)}
          WHERE section_id = ${id}`,
    );
    await schedule(id, day(1), [FIVE]);
    expect(await rowsOf(id)).toEqual([`0 960 ${day(-30)}..${day(-10)}`, `0 1020 ${day(1)}..`]);
  });

  it('refuses overlapping hours, and the second of two admins who save at once', async () => {
    const id = await section();
    expect(await codeOf(await schedule(id, TODAY, [FOUR, FIVE]))).toEqual(
      refused(409, 'schedule_overlap'),
    );
    const app = racingApp(() => schedule(id, TODAY, [FOUR], { version: 1 }));
    expect(await codeOf(await schedule(id, TODAY, [FIVE], { version: 1, app }))).toEqual(
      refused(409, 'stale_version'),
    );
    expect(await rowsOf(id)).toEqual([`0 960 ${TODAY}..`]);
  });

  it('has a second line in the database, which refuses an overlap from any statement', async () => {
    const id = await section();
    const add = (from: string, to: string | null, starts = 960, weekday = 0, rowId = randomId()) =>
      fx.db.run(
        sql`INSERT INTO section_schedule
              (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
            VALUES (${rowId}, ${id}, ${weekday}, ${starts}, ${starts + 60}, ${from}, ${to})`,
      );
    const first = randomId();
    await add('2027-01-01', '2027-02-01', 960, 0, first);
    await expect(add('2027-01-31', null)).rejects.toThrow('section_schedule overlaps');
    await expect(add('2026-01-01', '2027-01-02', 1019)).rejects.toThrow(
      'section_schedule overlaps',
    );
    // The next hour, another weekday, and the days before and after.
    await add('2027-01-01', null, 1020);
    await add('2027-01-01', null, 960, 1);
    await add('2026-12-01', '2027-01-01');
    await add('2027-02-01', null);
    await expect(
      fx.db.run(sql`UPDATE section_schedule SET valid_to = NULL WHERE id = ${first}`),
    ).rejects.toThrow('section_schedule overlaps');
    // A row never overlaps itself.
    await fx.db.run(sql`UPDATE section_schedule SET valid_to = '2027-01-20' WHERE id = ${first}`);
    for (const [from, to] of [
      ['2027-02-30', null],
      ['2027-3-1', null],
      ['x', null],
      ['2027-03-01', 'x'],
      ['2027-03-01', '2027-03-01'],
    ] as const) {
      await expect(add(from, to, 0, 5), `${from} ${to}`).rejects.toThrow('CHECK constraint failed');
    }
  });
});

describe('the teachers', () => {
  it('are assigned once and removed at once, both with their ID in the audit log', async () => {
    const [id, who] = [await section(), await teacher()];
    expect(await (await assign(id, who)).json()).toEqual({ saved: true, clashes: [] });
    expect((await assign(id, who)).status).toBe(200);
    expect(await page(id)).toMatchObject({ version: 2, teachers: [{ personId: who }] });
    expect((await remove(id, who)).status).toBe(204);
    expect((await remove(id, who)).status).toBe(204);
    expect(await page(id)).toMatchObject({ version: 3, teachers: [] });
    expect(await auditOf(id)).toEqual([
      'section.created {}',
      `section.teacher_assigned {"teacherId":"${who}"}`,
      `section.teacher_removed {"teacherId":"${who}"}`,
    ]);
  });

  it('are assigned only after a recent password, and removed without one', async () => {
    const [id, who, other] = [await section(), await teacher(), await teacher()];
    await assign(id, who);
    for (const reauthAt of [null, Date.now() - 6 * 60_000]) {
      token = await seedSession(fx.db, { personId, role: 'admin', reauthAt });
      expect(await codeOf(await assign(id, other))).toEqual(refused(403, 'reauth_required'));
    }
    expect((await page(id)).teachers).toMatchObject([{ personId: who }]);
    expect((await remove(id, who)).status).toBe(204);
  });

  it('are removed once when two admins remove them at once', async () => {
    const [id, who] = [await section(), await teacher()];
    await assign(id, who);
    const app = racingApp(() => remove(id, who));
    expect((await remove(id, who, app)).status).toBe(204);
    expect((await page(id)).version).toBe(3);
    expect(await auditOf(id)).toHaveLength(3);
  });

  it('need an active account with the teacher role, also when it ends at that moment', async () => {
    const id = await section();
    const parent = (await fx.account({ roles: ['parent'] })).personId;
    for (const who of [parent, await teacher('disabled'), randomId()]) {
      expect(await codeOf(await assign(id, who))).toEqual(refused(409, 'teacher_unavailable'));
    }
    const losing = await teacher();
    expect(
      await codeOf(
        await assign(
          id,
          losing,
          false,
          racingApp(() => revokeTeacher(losing)),
        ),
      ),
    ).toEqual(refused(409, 'teacher_unavailable'));
    const erased = await teacher();
    const erasing = racingApp(() =>
      erasureService(realParticipants).run({
        personId: erased,
        mode: 'anonymise',
        actorId: personId,
      }),
    );
    expect(await codeOf(await assign(id, erased, false, erasing))).toEqual(
      refused(409, 'teacher_unavailable'),
    );
    expect((await page(id)).teachers).toEqual([]);
  });

  it('keep the role while they teach, also when assigned at that moment', async () => {
    const [id, who] = [await section(), await teacher()];
    await assign(id, who);
    expect(await codeOf(await revokeTeacher(who))).toEqual(refused(409, 'role_in_use'));
    await remove(id, who);
    const app = racingApp(() => assign(id, who));
    expect(await codeOf(await revokeTeacher(who, app))).toEqual(refused(409, 'role_in_use'));
    await remove(id, who);
    expect((await revokeTeacher(who)).status).toBe(204);
  });

  it('are removed from every section when they are erased', async () => {
    const [id, who, other] = [await section(), await teacher(), await teacher()];
    await assign(id, who);
    await assign(id, other);
    await erasureService(realParticipants).run({
      personId: who,
      mode: 'anonymise',
      actorId: personId,
    });
    expect((await page(id)).teachers.map((left) => left.personId)).toEqual([other]);
  });

  it('may teach two sections at one time only once the admin accepted it', async () => {
    const [one, two, who] = [await section(), await section(), await teacher()];
    await schedule(one, day(1), [FOUR]);
    await schedule(two, day(1), [FIVE]);
    await assign(one, who);
    const clash = async (response: Response) => ((await response.json()) as ClashResult).clashes;
    const expected = {
      teacherId: who,
      teacherName: expect.any(String),
      sectionName: nameOf(one),
      ...FOUR,
    };
    expect(await clash(await assign(two, who))).toEqual([expected]);
    expect((await page(two)).teachers).toEqual([]);
    expect(await (await assign(two, who, true)).json()).toEqual({ saved: true, clashes: [] });

    // Hours that already ended are no reason to ask, though both sections met then.
    await backdate(one, 30);
    const [ended, third] = [await section(), await section()];
    await schedule(ended, day(1), [FOUR]);
    await fx.db.run(
      sql`UPDATE section_schedule SET valid_from = ${day(-9)}, valid_to = ${day(-2)}
          WHERE section_id = ${ended}`,
    );
    expect(await clash(await assign(ended, who))).toEqual([]);
    await schedule(third, day(1), [{ ...FOUR, weekday: 4 }]);
    expect(await clash(await assign(third, who))).toEqual([]);

    // The same for a schedule, which also sees hours that have not begun.
    const { version } = await page(two);
    expect(await clash(await schedule(two, day(5), [{ ...FOUR, startsMinute: 1049 }]))).toEqual([
      expected,
    ]);
    expect((await page(two)).version).toBe(version);
    expect(
      await clash(await schedule(two, day(5), [{ ...FOUR, startsMinute: 1050, endsMinute: 1100 }])),
    ).toEqual([]);
    expect((await schedule(two, day(5), [FOUR], { acceptClashes: true })).status).toBe(200);
  });
});

describe('archiving', () => {
  it('ends the schedule with the day and the teachers at once, and is for good', async () => {
    const [id, who, second] = [await section(), await teacher(), await teacher()];
    await schedule(id, TODAY, [FOUR]);
    await backdate(id, 30);
    await schedule(id, day(5), [FIVE]);
    await assign(id, who);
    await assign(id, second);
    expect((await archive(id)).status).toBe(204);
    expect(await rowsOf(id)).toEqual([`0 960 ${day(-30)}..${day(1)}`]);
    const archived = await page(id);
    expect(archived).toMatchObject({
      status: 'archived',
      teachers: [],
      timetable: { current: [FOUR], upcoming: null },
    });
    expect((await auditOf(id)).slice(-3)).toEqual([
      'section.archived {}',
      `section.teacher_removed {"teacherId":"${who}"}`,
      `section.teacher_removed {"teacherId":"${second}"}`,
    ]);
    // Read-only from now on.
    const { version } = archived;
    const refusals = await Promise.all([
      archive(id, version),
      schedule(id, day(1), [FIVE], { version }),
      call('PUT', `sections/${id}`, { ...fields('Synthetic Again'), version }),
      assign(id, who),
    ]);
    for (const answer of refusals) {
      expect(await codeOf(answer)).toEqual(refused(409, 'stale_version'));
    }
    expect((await remove(id, who)).status).toBe(204);
    expect(await page(id)).toEqual(archived);
    expect((await revokeTeacher(who)).status).toBe(204);
  });

  it('never leaves a teacher behind who was assigned at that moment, or the other way round', async () => {
    const [one, two, who] = [await section(), await section(), await teacher()];
    const late = await archive(
      one,
      1,
      racingApp(() => assign(one, who)),
    );
    expect(await codeOf(late)).toEqual(refused(409, 'stale_version'));
    expect(await page(one)).toMatchObject({ status: 'active', teachers: [{ personId: who }] });
    const app = racingApp(() => archive(two, 1));
    expect(await codeOf(await assign(two, who, false, app))).toEqual(refused(409, 'stale_version'));
    expect(await page(two)).toMatchObject({ status: 'archived', teachers: [] });
  });

  it('stays in the list, which counts the teachers and shows this week’s hours', async () => {
    const [open, closed, who] = [await section(), await section(), await teacher()];
    await schedule(open, TODAY, [FOUR]);
    await assign(open, who);
    await archive(closed);
    const { sections } = (await (await call('GET', 'sections')).json()) as {
      sections: { sectionId: string }[];
    };
    const found = (id: string) => sections.find(({ sectionId }) => sectionId === id);
    expect(found(open)).toMatchObject({
      status: 'active',
      teachers: 1,
      timetable: { current: [FOUR] },
    });
    expect(found(closed)).toMatchObject({ status: 'archived', teachers: 0 });
  });
});

describe('the query plans', () => {
  const plan = async (statement: ReturnType<typeof sql>) =>
    (await fx.db.all(sql`EXPLAIN QUERY PLAN ${statement}`, z.object({ detail: z.string() }))).map(
      ({ detail }) => detail,
    );

  it('use the index of each lookup', async () => {
    expect(await plan(sql`SELECT 1 FROM section_schedule WHERE section_id = 'x'`)).toEqual([
      expect.stringContaining('section_schedule_section'),
    ]);
    expect(await plan(sql`SELECT 1 FROM section_teachers WHERE teacher_id = 'x'`)).toEqual([
      expect.stringContaining('section_teachers_teacher'),
    ]);
    expect(await plan(sql`SELECT 1 FROM sections WHERE status = 'active' AND name = 'x'`)).toEqual([
      expect.stringContaining('sections_active_name'),
    ]);
  });
});
