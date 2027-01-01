// The evaluation and the next assignment through the real routes (T2.4, D-137), in workerd: who reads and writes,
// what is stored, and every other request that can get there first. A race is made certain, not likely: the
// other write runs right before the guarded batch. The clock is fixed. Synthetic data only.
import { addDays, centerTime } from '@dar-alwaqar/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { randomId } from '../../platform/crypto/tokens.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import type { RequestScope } from '../../platform/http/types.ts';
import {
  createFixture,
  type Fixture,
  sharedDb,
  TEST_ACCOUNTS,
} from '../../testing/accounts-fixture.workerd.ts';
import { erasureService, realParticipants } from '../../testing/erasure-scenario.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';
import {
  ASSIGNMENT_MAX_LENGTH,
  AssignmentSchema,
  cleanText,
  NOTE_MAX_LENGTH,
  StudentEvaluationSchema,
} from './model.ts';
import { createResealJob } from './service/reseal-job.ts';

const fx = createFixture();
const { db } = fx;
/** A Monday. The class is at 16:00 to 17:30, its attendance was sent, and it is 16:20. */
const TODAY = '2027-01-04';
const day = (offset: number) => addDays(TODAY, offset);
const [START, END] = [960, 1050];
const at = (heldOn: string, minute: number) => vi.setSystemTime(centerTime(heldOn, minute));
const NOTE = 'SYNTHETIC-NOTE أتقن الصفحة الأولى';
const TASK = 'SYNTHETIC-TASK من 1 إلى 5';

let teacher = '';
let token = '';
let adminId = '';
let admin = '';
let sectionId = '';
let sessionId = '';
let studentId = '';
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  at(TODAY, START + 20);
  await db.commit([sql`DELETE FROM evaluations`, sql`DELETE FROM assignments`]);
  teacher = (await fx.account({ roles: ['teacher'] })).personId;
  token = await seedSession(db, { personId: teacher, role: 'teacher' });
  adminId = (await fx.account({ roles: ['admin'] })).personId;
  admin = await seedSession(db, { personId: adminId, role: 'admin' });
  sectionId = await section();
  studentId = await student(sectionId);
  sessionId = await held(sectionId, [[studentId, 'present']]);
});
afterEach(() => {
  vi.useRealTimers();
});

async function section(teacherId = teacher): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
        VALUES (${id}, ${`Synthetic ${id}`}, 'male', 'active', 1, 1, 1)`,
    sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${id}, ${teacherId}, 1)`,
  ]);
  return id;
}
async function student(into: string, from = day(-30), to: string | null = null): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${id}, 'Synthetic Student', 'male', 'active', 1, 1)`,
    sql`INSERT INTO students (person_id, created_at) VALUES (${id}, 1)`,
    sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
        VALUES (${randomId()}, ${id}, ${into}, ${from}, ${to}, 1, ${to === null ? null : 1})`,
  ]);
  return id;
}
/** A session whose attendance was sent. */
async function held(
  of: string,
  marks: readonly (readonly [string, string])[],
  heldOn = TODAY,
): Promise<string> {
  const id = randomId();
  await db.commit([
    sql`INSERT INTO class_sessions VALUES (${id}, ${of}, ${heldOn}, ${START}, ${END}, 'extra',
          'submitted', 1, 1, 1)`,
    ...marks.map(
      ([who, status]) => sql`INSERT INTO attendance VALUES (${id}, ${who}, ${status}, 1, 1)`,
    ),
  ]);
  return id;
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
/** The same database with other keys for the notes: the ring as it is after a change. */
const withKeys = (notesKeys: string): Fixture =>
  createFixture(undefined, [], { config: { ...fx.config, notesKeys } });
const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

interface Options {
  readonly app?: App;
  readonly as?: string;
  readonly admin?: boolean;
  readonly of?: string;
  readonly heldOn?: string;
  readonly who?: string;
}
const pathOf = ({ admin: byAdmin, of = sectionId, heldOn = TODAY }: Options) =>
  `/api/${byAdmin ? 'admin' : 'teacher'}/class-sessions/${of}/${heldOn}/${START}`;
const tokenOf = (options: Options) => options.as ?? (options.admin ? admin : token);
const read = (options: Options = {}) =>
  send(options.app ?? fx.app, `${pathOf(options)}/evaluations/${options.who ?? studentId}`, {
    token: tokenOf(options),
  });
const GOOD = {
  memorization: 1 as number | null,
  tajweed: 2 as number | null,
  behavior: null as number | null,
  note: NOTE as string | null,
  version: null as number | null,
};
const save = (change: Partial<typeof GOOD> = {}, options: Options = {}) =>
  send(options.app ?? fx.app, `${pathOf(options)}/evaluations/${options.who ?? studentId}`, {
    method: 'PUT',
    token: tokenOf(options),
    body: { ...GOOD, ...change },
  });
const mark = (status: string, version: number, extra: object = {}, options: Options = {}) =>
  send(options.app ?? fx.app, `${pathOf(options)}/attendance/${studentId}`, {
    method: 'PATCH',
    token: tokenOf(options),
    body: { status, version, ...extra },
  });
const assign = (
  change: { assignmentId?: string; text?: string; replaces?: string | null } = {},
  options: Options = {},
) =>
  send(options.app ?? fx.app, `/api/teacher/students/${options.who ?? studentId}/assignment`, {
    method: 'PUT',
    token: tokenOf(options),
    body: { assignmentId: randomId(), text: TASK, replaces: null, ...change },
  });
/** The status, and the problem's code if there is one. */
async function outcome(response: Promise<Response>): Promise<string> {
  const answer = await response;
  return `${answer.status} ${((await answer.json()) as { code?: string }).code ?? ''}`.trim();
}
async function viewOf(response: Promise<Response>) {
  const answer = await response;
  expect(answer.status).toBe(200);
  expect(answer.headers.get('cache-control')).toBe('no-store');
  return StudentEvaluationSchema.parse(await answer.json());
}
const stored = (who = studentId) =>
  db.all(
    sql`SELECT memorization, tajweed, behavior, note_key_id AS "key", note_iv AS iv,
          note_ciphertext AS text, version FROM evaluations WHERE student_id = ${who}`,
    z.object({
      memorization: z.number().nullable(),
      tajweed: z.number().nullable(),
      behavior: z.number().nullable(),
      key: z.string().nullable(),
      iv: z.string().nullable(),
      text: z.string().nullable(),
      version: z.number(),
    }),
  );
const assigned = (who = studentId) =>
  db.all(
    sql`SELECT id, key_id AS "key", iv, ciphertext AS text, replaced_at IS NULL AS current
        FROM assignments WHERE student_id = ${who} ORDER BY created_at, replaced_at IS NULL`,
    z.object({
      id: z.string(),
      key: z.string(),
      iv: z.string(),
      text: z.string(),
      current: z.number(),
    }),
  );
const audited = (who = studentId) =>
  db.all(
    sql`SELECT actor_id AS actor, action, details FROM audit_log WHERE subject_id = ${who} ORDER BY id`,
    z.object({ actor: z.string().nullable(), action: z.string(), details: z.string() }),
  );
const run = (statement: ReturnType<typeof sql>) => db.commit([statement]);

describe('saving an evaluation', () => {
  it('keeps the grades and the note, and says who wrote it, never what', async () => {
    const before = await viewOf(read());
    expect(before).toMatchObject({ fullName: 'Synthetic Student', status: 'present' });
    expect(before.evaluation).toBeNull();
    const after = await viewOf(save());
    expect(after.evaluation).toEqual({
      memorization: 1,
      tajweed: 2,
      behavior: null,
      note: NOTE,
      noteUnavailable: false,
      version: 1,
    });
    expect(await viewOf(read())).toEqual(after);
    expect(await viewOf(read({ admin: true }))).toMatchObject({ evaluation: after.evaluation });
    const entries = await audited();
    expect(entries.map(({ actor, action }) => [actor, action])).toEqual([
      [teacher, 'evaluation.saved'],
    ]);
    expect(JSON.parse(entries[0]?.details ?? '')).toEqual({
      sectionId,
      heldOn: TODAY,
      startsMinute: START,
    });
  });

  it('corrects it from its version, and the entry names the fields only', async () => {
    await save();
    const after = await viewOf(save({ tajweed: 3, note: null, version: 1 }, { admin: true }));
    expect(after.evaluation).toMatchObject({ tajweed: 3, note: null, version: 2 });
    const entry = (await audited()).at(-1);
    expect(entry).toMatchObject({ actor: adminId, action: 'evaluation.corrected' });
    expect(JSON.parse(entry?.details ?? '')).toMatchObject({ fields: ['tajweed', 'note'] });
    expect(await outcome(save({ memorization: 4, version: 1 }))).toBe('409 stale_version');
    expect((await stored())[0]?.memorization).toBe(1);
  });

  it('answers a repeated request without writing twice', async () => {
    await save();
    expect((await viewOf(save())).evaluation?.version).toBe(1);
    expect((await viewOf(save({ version: 1 }))).evaluation?.version).toBe(1);
    expect(await audited()).toHaveLength(1);
    // Too late for a change, but not for the answer that was lost.
    at(day(2), END);
    expect((await viewOf(save())).evaluation?.version).toBe(1);
  });

  it('needs something to say, in the allowed range', async () => {
    const nothing = { memorization: null, tajweed: null, behavior: null };
    expect(await outcome(save({ ...nothing, note: null }))).toBe('422 validation_failed');
    expect(await outcome(save({ ...nothing, note: ' \n\u200f ' }))).toBe('422 validation_failed');
    expect(await outcome(save({ memorization: 0 }))).toBe('400 validation_failed');
    expect(await outcome(save({ memorization: 5 }))).toBe('400 validation_failed');
    expect(await outcome(save({ note: 'x'.repeat(NOTE_MAX_LENGTH + 1) }))).toBe(
      '422 validation_failed',
    );
    expect(await stored()).toEqual([]);
    expect((await save({ ...nothing, note: 'x'.repeat(NOTE_MAX_LENGTH) })).status).toBe(200);
  });

  it('is only for a student who attended, and was marked', async () => {
    const [late, absent, excused, unmarked] = await Promise.all([
      student(sectionId),
      student(sectionId),
      student(sectionId),
      student(sectionId),
    ]);
    const heldOn = day(-1);
    await held(
      sectionId,
      [
        [late, 'late'],
        [absent, 'absent'],
        [excused, 'excused'],
      ],
      heldOn,
    );
    expect(await outcome(save({}, { heldOn, who: late }))).toBe('200');
    expect(await outcome(save({}, { heldOn, who: absent }))).toBe('409 stale_version');
    expect(await outcome(save({}, { heldOn, who: excused }))).toBe('409 stale_version');
    expect(await outcome(save({}, { heldOn, who: unmarked }))).toBe('404 not_found');
    expect(await outcome(read({ heldOn, who: unmarked }))).toBe('404 not_found');
    expect(await viewOf(read({ heldOn, who: absent }))).toMatchObject({ status: 'absent' });
  });

  it('is not found before the attendance was sent', async () => {
    await run(
      sql`UPDATE class_sessions SET status = 'open', submitted_at = NULL WHERE id = ${sessionId}`,
    );
    expect(await outcome(read())).toBe('404 not_found');
    expect(await outcome(save())).toBe('404 not_found');
  });

  it("is the teacher's until 48 hours after the class, and an admin's at any time", async () => {
    at(day(2), END - 1);
    expect(await outcome(save())).toBe('200');
    at(day(2), END);
    expect(await outcome(save({ memorization: 3, version: 1 }))).toBe('409 session_not_open');
    expect((await viewOf(read())).evaluation?.memorization).toBe(1);
    at(day(90), END);
    admin = await seedSession(db, { personId: adminId, role: 'admin' });
    expect(await outcome(save({ memorization: 3, version: 1 }, { admin: true }))).toBe('200');
  });

  it('does not exist for a teacher of another section, or one who was unassigned', async () => {
    const other = (await fx.account({ roles: ['teacher'] })).personId;
    const stranger = await seedSession(db, { personId: other, role: 'teacher' });
    expect(await outcome(read({ as: stranger }))).toBe('404 not_found');
    expect(await outcome(save({}, { as: stranger }))).toBe('404 not_found');
    // Their own section does not open a student of this one.
    const own = await section(other);
    await held(own, []);
    expect(await outcome(read({ as: stranger, of: own }))).toBe('404 not_found');
    await run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`);
    expect(await outcome(read())).toBe('404 not_found');
    expect(await outcome(save())).toBe('404 not_found');
    expect(await stored()).toEqual([]);
  });

  it('loses every race without a trace', async () => {
    const unassigned = racingApp(() =>
      run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`),
    );
    expect(await outcome(save({}, { app: unassigned }))).toBe('404 not_found');
    await run(
      sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${sectionId}, ${teacher}, 1)`,
    );
    const signedOut = racingApp(() => run(sql`DELETE FROM sessions WHERE person_id = ${teacher}`));
    expect(await outcome(save({}, { app: signedOut }))).toBe('401 unauthenticated');
    token = await seedSession(db, { personId: teacher, role: 'teacher' });
    expect(await stored()).toEqual([]);
    expect(await audited()).toEqual([]);
  });

  it('does not write over what a colleague saved meanwhile', async () => {
    const first = racingApp(() => save({ memorization: 4 }, { admin: true }));
    expect(await outcome(save({}, { app: first }))).toBe('409 stale_version');
    const second = racingApp(() => save({ memorization: 3, version: 1 }, { admin: true }));
    expect(await outcome(save({ version: 1 }, { app: second }))).toBe('409 stale_version');
    expect(await stored()).toMatchObject([{ memorization: 3, version: 2 }]);
  });
});

describe('a student who is marked absent after an evaluation', () => {
  it('keeps the evaluation until the user agrees that it goes', async () => {
    await save();
    expect(await outcome(mark('absent', 1))).toBe('409 evaluation_exists');
    expect(await outcome(mark('excused', 1, { removesEvaluation: 2 }))).toBe(
      '409 evaluation_exists',
    );
    expect(await stored()).toHaveLength(1);
    // Late is still someone who attended.
    expect(await outcome(mark('late', 1))).toBe('200');
    expect(await stored()).toHaveLength(1);
    expect(await outcome(mark('absent', 2, { removesEvaluation: 1 }))).toBe('200');
    expect(await stored()).toEqual([]);
    expect((await audited()).map(({ action }) => action)).toEqual([
      'evaluation.saved',
      'attendance.corrected',
      'attendance.corrected',
      'evaluation.removed',
    ]);
  });

  it('is listed with who was evaluated, never with a text', async () => {
    const list = async () => {
      const answer = await send(fx.app, pathOf({}), { token });
      const text = await answer.text();
      expect(text).not.toContain('SYNTHETIC-NOTE');
      return (
        JSON.parse(text) as { students: { evaluationVersion: number | null }[] }
      ).students.map(({ evaluationVersion }) => evaluationVersion);
    };
    expect(await list()).toEqual([null]);
    await save();
    expect(await list()).toEqual([1]);
  });

  it('never loses an evaluation that was saved meanwhile', async () => {
    const saved = racingApp(() => save());
    expect(await outcome(mark('absent', 1, {}, { app: saved }))).toBe('409 evaluation_exists');
    expect(await stored()).toHaveLength(1);
    // Agreed to, but not to what a colleague wrote since: in the same moment, and before the page was sent.
    const agreed = { removesEvaluation: 1 };
    const changed = racingApp(() => save({ note: 'More', version: 1 }, { admin: true }));
    expect(await outcome(mark('absent', 1, agreed, { app: changed }))).toBe(
      '409 evaluation_exists',
    );
    expect(await outcome(mark('absent', 1, agreed))).toBe('409 evaluation_exists');
    expect((await viewOf(read())).evaluation?.note).toBe('More');
  });

  it('is not evaluated when the absence got there first', async () => {
    const absent = racingApp(() => mark('absent', 1));
    expect(await outcome(save({}, { app: absent }))).toBe('409 stale_version');
    expect(await stored()).toEqual([]);
  });

  it('is refused by the database too, from both sides', async () => {
    const absent = await student(sectionId);
    await run(sql`INSERT INTO attendance VALUES (${sessionId}, ${absent}, 'absent', 1, 1)`);
    const evaluate = (who: string, of = sessionId) =>
      run(
        sql`INSERT INTO evaluations VALUES (${of}, ${who}, 1, NULL, NULL, NULL, NULL, NULL, 1, 1)`,
      );
    await expect(evaluate(absent)).rejects.toThrow('needs a student who attended');
    await evaluate(studentId);
    await expect(
      run(sql`UPDATE attendance SET status = 'absent' WHERE student_id = ${studentId}`),
    ).rejects.toThrow('a student with an evaluation attended');
    await expect(
      run(sql`UPDATE evaluations SET student_id = ${absent} WHERE student_id = ${studentId}`),
    ).rejects.toThrow('keeps its student and session');
    await expect(
      run(sql`UPDATE evaluations SET memorization = NULL WHERE student_id = ${studentId}`),
    ).rejects.toThrow('CHECK');
    await expect(
      run(sql`UPDATE evaluations SET note_iv = 'iv' WHERE student_id = ${studentId}`),
    ).rejects.toThrow('CHECK');
  });
});

describe('the next assignment', () => {
  const current = async (options: Options = {}) => {
    const { assignable, assignment } = await viewOf(read(options));
    return { assignable, assignment };
  };

  it('replaces the one before, which is kept', async () => {
    const [first, second] = [randomId(), randomId()];
    const answer = await assign({ assignmentId: first });
    expect(answer.headers.get('cache-control')).toBe('no-store');
    expect(AssignmentSchema.parse(await answer.json())).toEqual({
      assignmentId: first,
      text: TASK,
    });
    at(TODAY, START + 21);
    expect((await assign({ assignmentId: second, replaces: first, text: 'Next' })).status).toBe(
      200,
    );
    expect(await current()).toEqual({
      assignable: true,
      assignment: { assignmentId: second, text: 'Next' },
    });
    expect((await assigned()).map(({ id, current: now }) => [id, now])).toEqual([
      [first, 0],
      [second, 1],
    ]);
    expect(await audited()).toEqual(
      [1, 2].map(() => ({
        actor: teacher,
        action: 'assignment.replaced',
        details: JSON.stringify({ sectionId }),
      })),
    );
  });

  it('answers a repeated request, and refuses one that read an older assignment', async () => {
    const first = randomId();
    await assign({ assignmentId: first });
    expect(await outcome(assign({ assignmentId: first }))).toBe('200');
    // Changed before it was sent again: never answered as if it was saved.
    expect(await outcome(assign({ assignmentId: first, text: 'Changed' }))).toBe(
      '409 stale_version',
    );
    expect(await outcome(assign())).toBe('409 stale_version');
    const other = await student(sectionId);
    expect(await outcome(assign({ assignmentId: first }, { who: other }))).toBe(
      '409 already_exists',
    );
    const colleague = racingApp(() => assign({ replaces: first, text: 'Colleague' }));
    expect(await outcome(assign({ replaces: first }, { app: colleague }))).toBe(
      '409 stale_version',
    );
    const twice = randomId();
    const same = racingApp(() => assign({ assignmentId: twice }, { who: other }));
    expect(await outcome(assign({ assignmentId: twice }, { who: other, app: same }))).toBe('200');
    expect(await assigned(other)).toHaveLength(1);
    expect(await audited()).toHaveLength(2);
  });

  it('needs a text that fits', async () => {
    expect(await outcome(assign({ text: ' \n ' }))).toBe('422 validation_failed');
    expect(await outcome(assign({ text: 'x'.repeat(ASSIGNMENT_MAX_LENGTH + 1) }))).toBe(
      '422 validation_failed',
    );
    expect(await outcome(assign({ text: 'x'.repeat(ASSIGNMENT_MAX_LENGTH) }))).toBe('200');
  });

  it('follows the student to another section, and leaves the teacher they had', async () => {
    const first = randomId();
    await assign({ assignmentId: first });
    const colleague = (await fx.account({ roles: ['teacher'] })).personId;
    const theirs = await seedSession(db, { personId: colleague, role: 'teacher' });
    const next = await section(colleague);
    const transfer = [
      sql`UPDATE enrollments SET ends_on = ${day(1)}, ended_at = 1 WHERE student_id = ${studentId}`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
          VALUES (${randomId()}, ${studentId}, ${next}, ${day(1)}, 1)`,
    ];
    await db.commit(transfer);
    // Until the day of the transfer nothing changes.
    expect((await current()).assignment?.assignmentId).toBe(first);
    expect(await outcome(assign({ replaces: first }, { as: theirs }))).toBe('404 not_found');
    at(day(1), START);
    // The session of yesterday is still theirs to evaluate, and the assignment is not.
    expect(await outcome(save())).toBe('200');
    expect(await current()).toEqual({ assignable: false, assignment: null });
    expect(await outcome(assign({ replaces: first }))).toBe('404 not_found');
    expect(await outcome(assign({ replaces: first }, { as: theirs }))).toBe('200');
  });

  it('is not for an admin, a stranger, a student who left or one who was erased', async () => {
    await assign();
    expect(await current({ admin: true })).toEqual({ assignable: false, assignment: null });
    expect(await outcome(assign({}, { as: admin }))).toBe('403 forbidden');
    const other = (await fx.account({ roles: ['teacher'] })).personId;
    const stranger = await seedSession(db, { personId: other, role: 'teacher' });
    expect(await outcome(assign({}, { as: stranger }))).toBe('404 not_found');
    const gone = await student(sectionId, day(-30), TODAY);
    expect(await outcome(assign({}, { who: gone }))).toBe('404 not_found');
    const notYet = await student(sectionId, day(1));
    expect(await outcome(assign({}, { who: notYet }))).toBe('404 not_found');
    const unassigned = racingApp(() =>
      run(sql`DELETE FROM section_teachers WHERE section_id = ${sectionId}`),
    );
    const fresh = await student(sectionId);
    expect(await outcome(assign({}, { who: fresh, app: unassigned }))).toBe('404 not_found');
    expect(await assigned(fresh)).toEqual([]);
  });

  it('is not written by someone who was signed out meanwhile', async () => {
    const signedOut = racingApp(() => run(sql`DELETE FROM sessions WHERE person_id = ${teacher}`));
    expect(await outcome(assign({}, { app: signedOut }))).toBe('401 unauthenticated');
    expect(await assigned()).toEqual([]);
  });
});

describe('the stored texts', () => {
  const everything = async () =>
    JSON.stringify([await stored(), await assigned(), await audited(), fx.events()]);

  it('are never in the database, the audit log or the logs as they were written', async () => {
    await save();
    await assign();
    await save({ note: `${NOTE} 2`, version: 1 });
    const kept = await everything();
    for (const word of ['SYNTHETIC-NOTE', 'SYNTHETIC-TASK', 'أتقن', btoa('SYNTHETIC-NOTE')]) {
      expect(kept).not.toContain(word);
    }
    expect((await stored())[0]).toMatchObject({ key: 'n1' });
    expect((await assigned())[0]).toMatchObject({ key: 'n1' });
  });

  it('do not open beside another student, in another session or as another assignment', async () => {
    const other = await student(sectionId);
    await run(sql`INSERT INTO attendance VALUES (${sessionId}, ${other}, 'present', 1, 1)`);
    const later = await held(sectionId, [[studentId, 'present']], day(-1));
    await save();
    await run(sql`INSERT INTO evaluations
      SELECT session_id, ${other}, 1, NULL, NULL, note_key_id, note_iv, note_ciphertext, 1, 1
      FROM evaluations WHERE student_id = ${studentId}`);
    await run(sql`INSERT INTO evaluations
      SELECT ${later}, student_id, 1, NULL, NULL, note_key_id, note_iv, note_ciphertext, 1, 1
      FROM evaluations WHERE student_id = ${studentId} AND session_id = ${sessionId}`);
    for (const options of [{ who: other }, { heldOn: day(-1) }]) {
      const { evaluation } = await viewOf(read(options));
      expect(evaluation).toMatchObject({ memorization: 1, note: null, noteUnavailable: true });
    }
    const [first, second] = [randomId(), randomId()];
    await assign({ assignmentId: first });
    await assign({ assignmentId: second, replaces: first, text: 'Next' });
    // An old text put in the place of the current one.
    await run(sql`UPDATE assignments SET (iv, ciphertext) =
      (SELECT iv, ciphertext FROM assignments WHERE id = ${first}) WHERE id = ${second}`);
    expect((await viewOf(read())).assignment).toEqual({ assignmentId: second, text: null });
    expect(
      fx
        .events()
        .filter(({ event }) => event === 'notes.unreadable')
        .at(-1),
    ).toMatchObject({
      level: 'error',
      reason: 'altered',
      keyId: 'n1',
    });
  });

  it('are kept when their key is missing: reading still works, and nothing is saved over them', async () => {
    await save();
    const first = randomId();
    await assign({ assignmentId: first });
    const before = await stored();
    const lost = withKeys(`n2:${newKey()}`);
    const view = await viewOf(read({ app: lost.app }));
    expect(view.evaluation).toMatchObject({ memorization: 1, note: null, noteUnavailable: true });
    expect(view.assignment).toEqual({ assignmentId: first, text: null });
    for (const change of [{ note: 'New' }, { note: null, memorization: 4 }, { note: null }]) {
      expect(await outcome(save({ ...change, version: 1 }, { app: lost.app }))).toBe(
        '503 service_unavailable',
      );
    }
    expect(await stored()).toEqual(before);
    expect(lost.events().find(({ event }) => event === 'notes.unreadable')).toMatchObject({
      reason: 'key_unknown',
      keyId: 'n1',
    });
    expect(JSON.stringify(lost.events())).not.toContain(studentId);
    // The key came back.
    expect((await viewOf(read())).evaluation?.note).toBe(NOTE);
  });
});

describe('erasing a student', () => {
  const erase = (mode: 'anonymise' | 'hard_delete') =>
    erasureService(realParticipants).run({ personId: studentId, mode, actorId: null });

  it('keeps the grades without a name, and no text', async () => {
    const earlier = await held(sectionId, [[studentId, 'late']], day(-1));
    await save();
    await save({ memorization: null, tajweed: null, note: NOTE }, { heldOn: day(-1) });
    expect(await stored()).toHaveLength(2);
    await assign();
    await erase('anonymise');
    expect(await stored()).toEqual([
      { memorization: 1, tajweed: 2, behavior: null, key: null, iv: null, text: null, version: 2 },
    ]);
    expect(await assigned()).toEqual([]);
    expect(earlier).not.toBe(sessionId);
    expect(await outcome(read())).toBe('404 not_found');
    expect(await outcome(save({ version: 2 }, { admin: true }))).toBe('404 not_found');
    expect(await outcome(assign())).toBe('404 not_found');
  });

  it('removes every row when nothing may stay', async () => {
    await save();
    await assign();
    await erase('hard_delete');
    expect([await stored(), await assigned()]).toEqual([[], []]);
  });

  it('wins over an evaluation that is being saved', async () => {
    const erased = racingApp(() => erase('anonymise'));
    expect(await outcome(save({}, { app: erased }))).toBe('404 not_found');
    expect(await stored()).toEqual([]);
  });
});

describe('moving the texts to a new key', () => {
  const lines: Record<string, unknown>[] = [];
  const write = (fields: object) => {
    lines.push({ ...fields });
  };
  const scope = {
    trace: {},
    logger: { debug: write, info: write, warn: write, error: write },
  } as unknown as RequestScope;
  const reseal = async (from: Fixture, rows?: number, appDb: Database = db) => {
    lines.length = 0;
    await createResealJob({ db: appDb, config: from.config }, rows).run(scope, Date.now());
    return lines;
  };
  const rotated = () => withKeys(`n2:${newKey()},${fx.config.notesKeys}`);

  it('moves a few at a time, changes no version, and says when nothing waits', async () => {
    await held(sectionId, [[studentId, 'present']], day(-1));
    await save();
    await save({ note: 'Yesterday' }, { heldOn: day(-1) });
    await assign();
    const after = rotated();
    expect(await reseal(after, 1)).toEqual([
      { event: 'notes.resealed', moved: 2, waiting: 1, unreadable: 0 },
    ]);
    expect(await reseal(after, 1)).toEqual([
      { event: 'notes.resealed', moved: 1, waiting: 0, unreadable: 0 },
    ]);
    expect(await reseal(after)).toEqual([]);
    expect((await stored()).map(({ key, version }) => [key, version])).toEqual([
      ['n2', 1],
      ['n2', 1],
    ]);
    const view = await viewOf(read({ app: after.app }));
    expect(view.evaluation?.note).toBe(NOTE);
    expect(view.assignment?.text).toBe(TASK);
    expect(await audited()).toHaveLength(3);
  });

  it('never puts an old text over one that was saved meanwhile', async () => {
    await save();
    const after = rotated();
    const racing: Database = {
      ...db,
      commit: async (statements) => {
        await save({ note: 'Newer', version: 1 });
        return db.commit(statements);
      },
    };
    expect(await reseal(after, undefined, racing)).toMatchObject([{ moved: 0, waiting: 1 }]);
    expect((await viewOf(read())).evaluation?.note).toBe('Newer');
  });

  it('goes on past a text it cannot read, and says so', async () => {
    const other = await student(sectionId);
    await run(sql`INSERT INTO attendance VALUES (${sessionId}, ${other}, 'present', 1, 1)`);
    await save();
    await save({}, { who: other });
    await run(sql`UPDATE evaluations SET note_ciphertext = 'AAAA' WHERE student_id = ${studentId}`);
    const after = rotated();
    expect(await reseal(after)).toEqual([
      { event: 'notes.unreadable', reason: 'altered', keyId: 'n1' },
      { event: 'notes.resealed', moved: 1, waiting: 1, unreadable: 1 },
    ]);
    const lost = withKeys(`n3:${newKey()}`);
    expect(await reseal(lost)).toEqual([
      { event: 'notes.unreadable', reason: 'key_unknown', keyId: 'n1' },
      { event: 'notes.unreadable', reason: 'key_unknown', keyId: 'n2' },
      { event: 'notes.resealed', moved: 0, waiting: 0, unreadable: 2 },
    ]);
  });
});

describe('a text in its stored form', () => {
  it('keeps line breaks and drops what is invisible', () => {
    expect(cleanText('  one\r\ntwo\u2028three\tfour\u0000\u202e\u200f  ', 300)).toBe(
      'one\ntwo\nthree four',
    );
    // The sign at the end of a verse is visible, whatever its category.
    expect(cleanText('من \u06dd\u200f5', 300)).toBe('من \u06dd5');
    expect(cleanText('\u200f \n', 300)).toBeNull();
    expect(cleanText('x\ud800', 300)).toBeUndefined();
    // Measured after it is cleaned.
    expect(cleanText(` ${'x'.repeat(5)} `, 5)).toBe('xxxxx');
    expect(cleanText('x'.repeat(6), 5)).toBeUndefined();
  });
});
