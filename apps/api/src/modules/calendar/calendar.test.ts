// The calendar through the real routes (T2.1), in workerd: closures, extra, cancelled and restored sessions, and
// what a new schedule does to them. Each refusal is also a race: the other write runs right before the guarded
// batch. Attendance is above this module, so a submitted session is written by hand. Synthetic data only.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import { weekdayOf } from './model.ts';

const fx = createFixture();
const db = fx.db;
const day = (offset: number) => addDays(centerDate(Date.now()), offset);
/** The section meets at 16:00 on this day of the week. */
const MEETS = day(7);
const [START, END] = [960, 1050];

let personId = '';
let token = '';
let sectionId = '';
beforeEach(async () => {
  await db.commit([sql`DELETE FROM center_closures`, sql`DELETE FROM class_sessions`]);
  ({ personId } = await fx.account({ roles: ['admin'] }));
  token = await seedSession(db, { personId, role: 'admin' });
  sectionId = await section();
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
const call = (method: string, path: string, body?: unknown, app: App = fx.app) =>
  send(app, `/api/admin/${path}`, { method, token, ...(body === undefined ? {} : { body }) });
/** The status, and the problem's code if there is one. */
async function outcome(response: Promise<Response>): Promise<string> {
  const answer = await response;
  if (answer.status === 204) return '204';
  return `${answer.status} ${((await answer.json()) as { code?: string }).code ?? ''}`.trim();
}

async function section(): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1, 1)`,
    sql`INSERT INTO section_schedule (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to)
        VALUES (${randomId()}, ${id}, ${weekdayOf(MEETS)}, ${START}, ${END}, ${day(-60)}, NULL)`,
  ]);
  return id;
}
const versionOf = async () =>
  (
    await db.first(
      sql`SELECT version FROM sections WHERE id = ${sectionId}`,
      z.object({ version: z.number() }),
    )
  )?.version ?? 0;

const close = (startsOn: string, endsOn = startsOn, app?: App, closureId = randomId()) =>
  call('POST', 'closures', { closureId, startsOn, endsOn, label: ' Synthetic  closure ' }, app);
const add = (heldOn: string, startsMinute: number, app?: App, sessionId = randomId()) =>
  call(
    'POST',
    'class-sessions',
    { sessionId, sectionId, heldOn, startsMinute, endsMinute: startsMinute + 60 },
    app,
  );
const cancel = (heldOn: string, startsMinute = START, app?: App) =>
  call('POST', 'class-sessions/cancel', { sectionId, heldOn, startsMinute }, app);
const restore = (heldOn: string, startsMinute = START, app?: App) =>
  call('POST', 'class-sessions/restore', { sectionId, heldOn, startsMinute }, app);
const reschedule = async (
  startsMinute: number,
  { from = day(1), app, ...more }: { from?: string; app?: App; acceptVoided?: boolean } = {},
) =>
  call(
    'PUT',
    `sections/${sectionId}/schedule`,
    {
      version: await versionOf(),
      from,
      slots: [{ weekday: weekdayOf(MEETS), startsMinute, endsMinute: startsMinute + 90 }],
      acceptClashes: false,
      ...more,
    },
    app,
  );
/** Attendance, as T2.2 will submit it. */
const submit = (heldOn: string, startsMinute = START) =>
  db.run(sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${heldOn}, ${startsMinute},
    ${startsMinute + 90}, 'scheduled', 'submitted', 1, 1, 1)`);

const stored = async () =>
  (
    await db.all(
      sql`SELECT held_on || ' ' || starts_minute || ' ' || kind || ' ' || status || ' ' || version AS text
          FROM class_sessions WHERE section_id = ${sectionId} ORDER BY held_on, starts_minute`,
      z.object({ text: z.string() }),
    )
  ).map(({ text }) => text);
const Closures = z.object({
  closures: z.array(
    z.object({
      closureId: z.string(),
      startsOn: z.string(),
      endsOn: z.string(),
      label: z.string(),
    }),
  ),
});
const closures = async () => Closures.parse(await (await call('GET', 'closures')).json()).closures;
const auditOf = (id: string) =>
  db.all(
    sql`SELECT action, details, subject_type AS type FROM audit_log
        WHERE subject_id = ${id} AND actor_id = ${personId} ORDER BY id`,
    z.object({ action: z.string(), details: z.string(), type: z.string() }),
  );
const signOut = () => db.run(sql`DELETE FROM sessions WHERE person_id = ${personId}`);

describe('closures', () => {
  it('are added with one form of the label, listed with the latest first, and removed', async () => {
    const [first, second] = [randomId(), randomId()];
    const saved = await close(day(3), day(5), undefined, first);
    expect([saved.status, await saved.json()]).toEqual([200, { saved: true, submittedOn: null }]);
    await close(day(6), day(6), undefined, second);
    expect(await closures()).toEqual([
      { closureId: second, startsOn: day(6), endsOn: day(6), label: 'Synthetic closure' },
      { closureId: first, startsOn: day(3), endsOn: day(5), label: 'Synthetic closure' },
    ]);
    expect((await call('GET', 'closures')).headers.get('cache-control')).toBe('no-store');
    expect(await outcome(call('DELETE', `closures/${first}`))).toBe('204');
    expect(await outcome(call('DELETE', `closures/${first}`))).toBe('404 not_found');
    expect((await closures()).map(({ closureId }) => closureId)).toEqual([second]);
    const details = JSON.stringify({ startsOn: day(3), endsOn: day(5) });
    expect(await auditOf(first)).toEqual([
      { action: 'closure.created', details, type: 'closure' },
      { action: 'closure.removed', details, type: 'closure' },
    ]);
  });

  it('never share a day, and an ID is used once', async () => {
    const id = randomId();
    await close(day(3), day(5), undefined, id);
    for (const [from, to] of [
      [day(5), day(6)],
      [day(1), day(3)],
      [day(4), day(4)],
      [day(2), day(9)],
    ] as const) {
      expect(await outcome(close(from, to))).toBe('409 closure_overlap');
    }
    expect(await outcome(close(day(8), day(8), undefined, id))).toBe('409 already_exists');
    expect(await outcome(close(day(1), day(2)))).toBe('200');
  });

  it.each([
    ['an end before the start', 3, 2],
    ['more than 30 days back', -31, -31],
    ['more than a year ahead', 367, 367],
    ['more than 120 days', 1, 121],
  ])('are refused: %s', async (_name, from, to) => {
    expect(await outcome(close(day(from), day(to)))).toBe('422 validation_failed');
  });

  it('may start 30 days back and last 120 days', async () => {
    expect(await outcome(close(day(-30), day(89)))).toBe('200');
  });

  it('are refused with a label that shows nothing, or with hidden characters', async () => {
    for (const label of ['   ', 'Syn\u202ethetic', 'a\u0000b']) {
      const body = { closureId: randomId(), startsOn: day(1), endsOn: day(1), label };
      expect(await outcome(call('POST', 'closures', body)), label).toBe('422 validation_failed');
    }
  });

  it('never lie over attendance: the answer names the first such day', async () => {
    await submit(day(-7));
    await submit(day(-14));
    const refused = await close(day(-20), day(2));
    expect(await refused.json()).toEqual({ saved: false, submittedOn: day(-14) });
    expect(await closures()).toEqual([]);
    expect(await outcome(close(day(-13), day(-8)))).toBe('200');
  });

  it('are refused when the days or the attendance came in the meantime', async () => {
    const [later, id] = [racingApp(() => close(MEETS)), randomId()];
    expect(await outcome(close(MEETS, MEETS, later, id))).toBe('409 closure_overlap');
    const [twice, same] = [randomId(), randomId()];
    const repeated = racingApp(() => close(day(1), day(1), undefined, twice));
    expect(await outcome(close(day(2), day(2), repeated, twice))).toBe('409 already_exists');
    const submitted = racingApp(() => submit(day(-7)));
    expect(await (await close(day(-7), day(-7), submitted, same)).json()).toEqual({
      saved: false,
      submittedOn: day(-7),
    });
    for (const one of [id, same]) expect(await auditOf(one)).toEqual([]);
  });

  it('are removed once', async () => {
    const id = randomId();
    await close(MEETS, MEETS, undefined, id);
    const app = racingApp(() => call('DELETE', `closures/${id}`));
    expect(await outcome(call('DELETE', `closures/${id}`, undefined, app))).toBe('404 not_found');
    expect(await auditOf(id)).toHaveLength(2);
  });
});

describe('an extra session', () => {
  it('is added at a free time, and its section is not the same any more', async () => {
    expect(await outcome(add(MEETS, 600))).toBe('204');
    expect(await stored()).toEqual([`${MEETS} 600 extra open 1`]);
    expect(await versionOf()).toBe(2);
    expect(await auditOf(sectionId)).toEqual([
      {
        action: 'class_session.added',
        details: JSON.stringify({ heldOn: MEETS, startsMinute: 600 }),
        type: 'section',
      },
    ]);
  });

  it('never meets another session of the section, a cancelled one included', async () => {
    await add(MEETS, 600);
    for (const start of [541, 600, 659, START - 59, END - 1]) {
      expect(await outcome(add(MEETS, start)), String(start)).toBe('409 session_overlap');
    }
    await cancel(MEETS);
    expect(await outcome(add(MEETS, START))).toBe('409 session_overlap');
    expect(await outcome(add(MEETS, 660))).toBe('204');
    expect(await outcome(add(MEETS, START - 60))).toBe('204');
  });

  it('may take the time of a cancelled one once the schedule dropped it', async () => {
    await cancel(MEETS);
    await reschedule(1200, { acceptVoided: true });
    expect(await outcome(add(MEETS, START))).toBe('204');
    expect(await stored()).toEqual([`${MEETS} ${START} extra open 1`]);
  });

  it('is refused on a closed day, in an archived or unknown section, and with a used ID', async () => {
    await close(day(2));
    expect(await outcome(add(day(2), 600))).toBe('409 center_closed');
    const id = randomId();
    await add(day(3), 600, undefined, id);
    expect(await outcome(add(day(4), 600, undefined, id))).toBe('409 already_exists');
    const same = randomId();
    const repeated = racingApp(() => add(day(5), 600, undefined, same));
    expect(await outcome(add(day(4), 600, repeated, same))).toBe('409 already_exists');
    await db.run(
      sql`UPDATE sections SET status = 'archived', archived_at = 1 WHERE id = ${sectionId}`,
    );
    expect(await outcome(add(day(4), 600))).toBe('409 stale_version');
    sectionId = randomId();
    expect(await outcome(add(day(4), 600))).toBe('404 not_found');
  });

  it('may be entered 30 days late and a year ahead, and no more', async () => {
    for (const offset of [-31, 367]) {
      expect(await outcome(add(day(offset), 600))).toBe('422 validation_failed');
    }
    for (const offset of [-30, 366]) expect(await outcome(add(day(offset), 600))).toBe('204');
  });

  it('is refused when another one, a closure or another schedule got there first', async () => {
    const other = racingApp(() => add(MEETS, 630));
    expect(await outcome(add(MEETS, 600, other))).toBe('409 session_overlap');
    const closed = racingApp(() => close(day(3)));
    expect(await outcome(add(day(3), 600, closed))).toBe('409 center_closed');
    const moved = racingApp(() => reschedule(1200));
    expect(await outcome(add(day(14), 1230, moved))).toBe('409 session_overlap');
    expect(await stored()).toEqual([`${MEETS} 630 extra open 1`]);
  });
});

it('never adds an extra session over attendance', async () => {
  const app = racingApp(() => submit(MEETS, 600));
  expect(await outcome(add(MEETS, 600, app))).toBe('409 session_overlap');
  expect(await stored()).toEqual([`${MEETS} 600 scheduled submitted 1`]);
});

it('lists the extra and cancelled sessions from today on, and nothing a closure hides', async () => {
  const list = async () =>
    (
      (await (await call('GET', `sections/${sectionId}/class-sessions`)).json()) as {
        sessions: unknown;
      }
    ).sessions;
  expect(await list()).toEqual([]);
  await cancel(day(-7));
  await cancel(MEETS);
  await cancel(day(14));
  await restore(day(14));
  await add(day(0), 600);
  await add(day(-1), 600);
  await add(MEETS, 600);
  await cancel(MEETS, 600);
  const extra = { startsMinute: 600, endsMinute: 660, extra: true };
  expect(await list()).toEqual([
    { heldOn: day(0), ...extra, cancelled: false },
    { heldOn: MEETS, ...extra, cancelled: true },
    { heldOn: MEETS, startsMinute: START, endsMinute: END, extra: false, cancelled: true },
  ]);
  await close(MEETS);
  expect(await list()).toEqual([{ heldOn: day(0), ...extra, cancelled: false }]);
});

describe('cancelling and restoring', () => {
  it('a session is cancelled once and restored once, with an entry each', async () => {
    for (let round = 0; round < 2; round += 1) expect(await outcome(cancel(MEETS))).toBe('204');
    expect(await stored()).toEqual([`${MEETS} ${START} scheduled cancelled 1`]);
    for (let round = 0; round < 2; round += 1) expect(await outcome(restore(MEETS))).toBe('204');
    expect(await stored()).toEqual([`${MEETS} ${START} scheduled open 2`]);
    await cancel(MEETS);
    expect(await stored()).toEqual([`${MEETS} ${START} scheduled cancelled 3`]);
    expect((await auditOf(sectionId)).map(({ action }) => action)).toEqual([
      'class_session.cancelled',
      'class_session.restored',
      'class_session.cancelled',
    ]);
  });

  it('works on an extra session too, and long after the class', async () => {
    await add(day(2), 600);
    expect(await outcome(cancel(day(2), 600))).toBe('204');
    expect(await stored()).toEqual([`${day(2)} 600 extra cancelled 2`]);
    expect(await outcome(restore(day(2), 600))).toBe('204');
    expect(await outcome(cancel(day(-56)))).toBe('204');
  });

  it('is refused where the section has no session, or the attendance is in', async () => {
    for (const [heldOn, start] of [
      [day(6), START],
      [MEETS, START + 1],
      [day(-63), START],
    ] as const) {
      expect(await outcome(cancel(heldOn, start))).toBe('409 stale_version');
      expect(await outcome(restore(heldOn, start))).toBe('409 session_not_restorable');
    }
    await close(MEETS);
    expect(await outcome(cancel(MEETS))).toBe('409 stale_version');
    await submit(day(-7));
    expect(await outcome(cancel(day(-7)))).toBe('409 session_submitted');
    expect(await outcome(restore(day(-7)))).toBe('409 session_submitted');
    sectionId = randomId();
    expect(await outcome(cancel(day(-7)))).toBe('404 not_found');
    expect(await outcome(restore(day(-7)))).toBe('404 not_found');
  });

  it('cannot be undone under a closure, or once the schedule changed', async () => {
    await cancel(MEETS);
    const id = randomId();
    await close(MEETS, MEETS, undefined, id);
    expect(await outcome(restore(MEETS))).toBe('409 session_not_restorable');
    await call('DELETE', `closures/${id}`);
    await reschedule(1200, { acceptVoided: true });
    expect(await outcome(restore(MEETS))).toBe('409 session_not_restorable');
    // An extra one whose time the schedule took meanwhile.
    await add(MEETS, 600);
    await cancel(MEETS, 600);
    expect(await outcome(reschedule(630))).toBe('200');
    expect(await outcome(restore(MEETS, 600))).toBe('409 session_not_restorable');
  });

  it('loses against attendance, a closure or a schedule that got there first', async () => {
    const submitted = racingApp(() => submit(MEETS));
    expect(await outcome(cancel(MEETS, START, submitted))).toBe('409 session_submitted');
    const closed = racingApp(() => close(day(14)));
    expect(await outcome(cancel(day(14), START, closed))).toBe('409 stale_version');
    await cancel(day(21));
    const closedAgain = racingApp(() => close(day(21)));
    expect(await outcome(restore(day(21), START, closedAgain))).toBe('409 session_not_restorable');
    const moved = racingApp(() => reschedule(1200, { from: day(22) }));
    expect(await outcome(cancel(day(28), START, moved))).toBe('409 stale_version');
  });

  it('writes one entry when two admins do the same at once', async () => {
    const cancelled = racingApp(() => cancel(MEETS));
    expect(await outcome(cancel(MEETS, START, cancelled))).toBe('204');
    const restored = racingApp(() => restore(MEETS));
    expect(await outcome(restore(MEETS, START, restored))).toBe('204');
    expect(await auditOf(sectionId)).toHaveLength(2);
  });
});

describe('a new schedule', () => {
  it('is refused over an extra session, from its first day on, unless that one is cancelled', async () => {
    await add(MEETS, 600);
    expect(await outcome(reschedule(630))).toBe('409 session_overlap');
    expect(await outcome(reschedule(660))).toBe('200');
    expect(await outcome(reschedule(630, { from: addDays(MEETS, 1) }))).toBe('200');
    await cancel(MEETS, 600);
    expect(await outcome(reschedule(630))).toBe('200');
  });

  it('is refused when an extra session came, or came back, in the meantime', async () => {
    const added = racingApp(() => add(MEETS, 600));
    expect(await outcome(reschedule(630, { app: added }))).toBe('409 stale_version');
    await cancel(MEETS, 600);
    const restored = racingApp(() => restore(MEETS, 600));
    expect(await outcome(reschedule(630, { app: restored }))).toBe('409 stale_version');
  });

  it('names the cancelled sessions it makes void, and what takes their place, until accepted', async () => {
    await cancel(MEETS);
    // A cancelled extra session takes nothing's place.
    await add(MEETS, 600);
    await cancel(MEETS, 600);
    await cancel(day(14));
    await close(day(14));
    const asked = await reschedule(1020);
    // On the closed day there was no session to lose.
    expect(await asked.json()).toEqual({
      saved: false,
      clashes: [],
      voided: [{ heldOn: MEETS, startsMinute: START, instead: [1020] }],
    });
    const version = await versionOf();
    await reschedule(1020);
    expect(await versionOf()).toBe(version);
    const accepted = await reschedule(1020, { acceptVoided: true });
    expect(await accepted.json()).toEqual({ saved: true, clashes: [], voided: [] });
    // They are gone, also for a schedule that brings the time back.
    expect(await stored()).toEqual([`${MEETS} 600 extra cancelled 2`]);
    expect(await (await reschedule(START)).json()).toMatchObject({ saved: true });
    expect(await outcome(restore(MEETS))).toBe('204');
    expect(await stored()).toEqual([`${MEETS} 600 extra cancelled 2`]);
  });

  it('that waits still gives its days, so replacing it by a later one is checked from its first', async () => {
    // 16:00 now, 10:00 from tomorrow: 15:30 is free on MEETS, until the 10:00 schedule goes.
    await reschedule(600);
    await add(MEETS, 930);
    expect(await outcome(reschedule(600, { from: day(14) }))).toBe('409 session_overlap');
    await cancel(MEETS, 930);
    await cancel(MEETS, 600);
    const asked = await reschedule(600, { from: day(14) });
    expect(await asked.json()).toEqual({
      saved: false,
      clashes: [],
      voided: [{ heldOn: MEETS, startsMinute: 600, instead: [START] }],
    });
    expect(await stored()).toHaveLength(2);
    await reschedule(600, { from: day(14), acceptVoided: true });
    expect(await stored()).toEqual([]);
  });

  it('takes the time of a cancelled extra session as a regular one', async () => {
    await add(MEETS, 600);
    await cancel(MEETS, 600);
    expect(await (await reschedule(600)).json()).toMatchObject({ saved: true });
    expect(await stored()).toEqual([]);
    await cancel(MEETS, 600);
    await restore(MEETS, 600);
    expect(await stored()).toEqual([`${MEETS} 600 scheduled open 2`]);
    expect(await outcome(reschedule(600))).toBe('200');
    // Restored, it is no cancellation to name, and it goes with its slot.
    expect(await (await reschedule(1020)).json()).toMatchObject({ saved: true });
    expect(await stored()).toEqual([]);
  });

  it('names the regular session that takes a cancelled extra one’s time', async () => {
    await cancel(MEETS);
    await add(MEETS, 600);
    await cancel(MEETS, 600);
    expect(await (await reschedule(600)).json()).toMatchObject({
      voided: [{ heldOn: MEETS, startsMinute: START, instead: [600] }],
    });
  });

  it('is refused when a session was cancelled in the meantime: nobody saw what it voids', async () => {
    const app = racingApp(() => cancel(MEETS));
    expect(await outcome(reschedule(1020, { app }))).toBe('409 stale_version');
  });

  it('never removes attendance', async () => {
    await submit(MEETS);
    expect(await outcome(reschedule(1020))).toBe('200');
    expect(await stored()).toEqual([`${MEETS} ${START} scheduled submitted 1`]);
  });

  it('says nothing about a cancelled session it keeps, or one before its first day', async () => {
    await cancel(MEETS);
    expect(await (await reschedule(START)).json()).toMatchObject({ saved: true });
    const later = await reschedule(1020, { from: addDays(MEETS, 1) });
    expect(await later.json()).toMatchObject({ saved: true });
  });
});

describe('archiving a section', () => {
  const archive = async () =>
    call('POST', `sections/${sectionId}/archive`, { version: await versionOf() });

  it('drops what was planned from tomorrow on, and keeps the past and attendance', async () => {
    await cancel(day(-7));
    await add(day(0), 1300);
    await add(day(1), 600);
    await submit(day(2));
    expect(await outcome(archive())).toBe('204');
    expect((await stored()).map((text) => text.slice(0, 10))).toEqual([day(-7), day(0), day(2)]);
  });

  it('adds nothing from then on, and still says what was held before', async () => {
    await cancel(day(-7));
    const racing = racingApp(archive);
    expect(await outcome(add(day(1), 600, racing))).toBe('409 stale_version');
    expect(await outcome(cancel(day(7)))).toBe('409 stale_version');
    expect(await outcome(restore(day(7)))).toBe('409 session_not_restorable');
    expect(await outcome(cancel(day(-14)))).toBe('204');
    expect(await outcome(restore(day(-7)))).toBe('204');
    expect(await stored()).toEqual([
      `${day(-14)} ${START} scheduled cancelled 1`,
      `${day(-7)} ${START} scheduled open 2`,
    ]);
  });
});

it('writes nothing for an admin who is signed out in the meantime', async () => {
  const closureId = randomId();
  await close(day(3), day(3), undefined, closureId);
  await cancel(day(14));
  const before = [await stored(), (await auditOf(sectionId)).length];
  for (const request of [
    (app: App) => close(day(1), day(1), app),
    (app: App) => call('DELETE', `closures/${closureId}`, undefined, app),
    (app: App) => add(MEETS, 600, app),
    (app: App) => cancel(MEETS, START, app),
    (app: App) => restore(day(14), START, app),
  ]) {
    expect(await outcome(request(racingApp(signOut)))).toBe('401 unauthenticated');
    token = await seedSession(db, { personId, role: 'admin' });
  }
  expect([await stored(), (await auditOf(sectionId)).length]).toEqual(before);
  expect(await closures()).toHaveLength(1);
});

describe('the database’s second line', () => {
  it.each([
    ['closures that share a day', 'center_closures overlap'],
    ['a changed closure', 'center_closures never change'],
    ['a session that moves', 'class_sessions keep their session'],
    ['two sessions that start together', 'UNIQUE constraint failed'],
    ['attendance without its time', 'CHECK constraint failed'],
    ['cancelling a session with attendance', 'class_sessions with attendance are not cancelled'],
  ])('refuses %s', async (name, message) => {
    await close(day(3), day(5));
    await submit(MEETS);
    const statements = {
      'closures that share a day': sql`INSERT INTO center_closures VALUES (${randomId()}, ${day(5)}, ${day(6)}, 'x', 1)`,
      'a changed closure': sql`UPDATE center_closures SET label = 'x'`,
      'a session that moves': sql`UPDATE class_sessions SET held_on = ${day(1)}`,
      'two sessions that start together': sql`INSERT INTO class_sessions VALUES (${randomId()}, ${sectionId}, ${MEETS}, ${START}, ${END}, 'extra', 'open', NULL, 1, 1)`,
      'cancelling a session with attendance': sql`UPDATE class_sessions SET status = 'cancelled', submitted_at = NULL`,
      'attendance without its time': sql`UPDATE class_sessions SET submitted_at = NULL`,
    }[name];
    if (statements === undefined) throw new Error('No statement.');
    await expect(db.run(statements)).rejects.toThrow(message);
  });
});
