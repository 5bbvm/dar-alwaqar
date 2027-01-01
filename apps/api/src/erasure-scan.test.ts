// The erasure scans (D-070, D-089): a person is planted as data subject and as actor, with unique
// synthetic markers in every declared value, the real participants (plus test-only history tables)
// erase them, and every row of every table is read back. No marker may remain anywhere, except the
// retired login code, whose exclusion is the approved design. The scan itself is proven by canaries:
// a marker in a table nobody covers MUST be found, and an erasure missing a participant MUST leave a
// finding. Synthetic data only.
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sql } from './platform/db/sql.ts';
import { sharedDb } from './testing/accounts-fixture.workerd.ts';
import { createTestTables, findValue, userTables } from './testing/erasure-scan.workerd.ts';
import {
  erasureService,
  hmac,
  marker,
  plant,
  realParticipants,
  withHistory,
} from './testing/erasure-scenario.workerd.ts';

beforeAll(async () => {
  await createTestTables();
});

const Attendance = z.object({
  id: z.number(),
  student_id: z.string(),
  marked_by: z.string().nullable(),
  comment: z.string().nullable(),
});
const attendanceOf = (column: 'student_id' | 'marked_by', personId: string) =>
  sharedDb.all(
    column === 'student_id'
      ? sql`SELECT id, student_id, marked_by, comment FROM zz_test_attendance WHERE student_id = ${personId} ORDER BY id`
      : sql`SELECT id, student_id, marked_by, comment FROM zz_test_attendance WHERE marked_by = ${personId} ORDER BY id`,
    Attendance,
  );

const AuditRow = z.object({
  id: z.number(),
  action: z.string(),
  actor_id: z.string().nullable(),
  subject_id: z.string(),
  details: z.string(),
});
const allAudit = () =>
  sharedDb.all(
    sql`SELECT id, action, actor_id, subject_id, details FROM audit_log ORDER BY id`,
    AuditRow,
  );

const PersonRow = z.object({
  status: z.string(),
  full_name: z.string().nullable(),
  gender: z.string().nullable(),
  erased_at: z.number().nullable(),
});
const personRow = (id: string) =>
  sharedDb.first(
    sql`SELECT status, full_name, gender, erased_at FROM people WHERE id = ${id}`,
    PersonRow,
  );

const count = async (query: ReturnType<typeof sql>): Promise<number> =>
  (await sharedDb.first(query, z.object({ n: z.number() })))?.n ?? -1;

describe.each([
  ['anonymise', 'anonymised'],
  ['hard_delete', 'deleted'],
] as const)('erasing a person: %s', (mode, status) => {
  it('leaves no planted value in any table, and keeps the retired code out of the account', async () => {
    const planted = await plant();
    const { lines, run } = erasureService(withHistory);
    await run({ personId: planted.subjectId, mode, actorId: planted.actorId });

    // The scan reads every table that exists at run time, so a table added later is covered too.
    const skipped = ['retired_login_codes'];
    const tables = await userTables({ skip: skipped });
    expect(tables).toEqual(
      expect.arrayContaining([
        'people',
        'accounts',
        'account_roles',
        'sessions',
        'login_throttle',
        'audit_log',
        'audit_notice_marks',
        'mfa_state',
        'mfa_pending',
        'mfa_totp',
        'mfa_passkeys',
        'mfa_codes',
        'zz_test_attendance',
      ]),
    );
    for (const value of planted.values) {
      expect(await findValue(value, tables), `a planted value survived in ${mode}`).toEqual([]);
    }
    // The retired-codes table is skipped above only for the code itself: nothing else may be there.
    for (const value of planted.values.filter((candidate) => candidate !== planted.loginCode)) {
      expect(await findValue(value, skipped), `a planted value reached ${skipped[0]}`).toEqual([]);
    }
    // The approved exception: the retired code is kept, linked to nobody, and is not in `accounts`.
    expect(
      await count(
        sql`SELECT count(*) AS n FROM retired_login_codes WHERE code = ${planted.loginCode}`,
      ),
    ).toBe(1);
    expect(
      await count(sql`SELECT count(*) AS n FROM accounts WHERE login_code = ${planted.loginCode}`),
    ).toBe(0);
    // Nothing the logger wrote carries a name, a code or a hash.
    for (const value of planted.values) {
      expect(lines.join('\n')).not.toContain(value);
    }
    expect(lines.map((line) => JSON.parse(line) as Record<string, unknown>)).toMatchObject([
      { event: 'person.erased', personId: planted.subjectId, mode },
    ]);
  });

  it('scrubs the person row to a tombstone with a status and a time', async () => {
    const planted = await plant();
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode,
      actorId: planted.actorId,
    });
    expect(await personRow(planted.subjectId)).toEqual({
      status,
      full_name: null,
      gender: null,
      erased_at: expect.any(Number),
    });
    // That the person was a student is kept with the tombstone, and removed by a hard delete (T1.3a).
    expect(
      await count(sql`SELECT count(*) AS n FROM students WHERE person_id = ${planted.subjectId}`),
    ).toBe(mode === 'anonymise' ? 1 : 0);
    // Nobody else is touched.
    expect((await personRow(planted.actorId))?.status).toBe('active');
    expect((await personRow(planted.otherId))?.status).toBe('active');
  });

  it('keeps rows where the person is only the actor, and they resolve to the tombstone', async () => {
    const planted = await plant();
    const before = await attendanceOf('marked_by', planted.subjectId);
    expect(before).toHaveLength(1);
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode,
      actorId: planted.actorId,
    });
    expect(await attendanceOf('marked_by', planted.subjectId)).toEqual(before);
    const joined = await sharedDb.first(
      sql`SELECT p.status AS status, p.full_name AS name
          FROM zz_test_attendance a JOIN people p ON p.id = a.marked_by
          WHERE a.marked_by = ${planted.subjectId}`,
      z.object({ status: z.string(), name: z.string().nullable() }),
    );
    expect(joined).toEqual({ status, name: null });
    // Somebody else's history is untouched, comments included.
    const bystander = await attendanceOf('student_id', planted.otherId);
    expect(bystander.map((row) => row.comment)).toEqual(
      expect.arrayContaining([planted.comments.bystander, planted.actorComment]),
    );
  });

  it('erases the account, roles, sessions and throttle row, and ends the sessions at once', async () => {
    const planted = await plant();
    const hash = await hmac(planted.loginCode);
    expect(
      await count(sql`SELECT count(*) AS n FROM sessions WHERE person_id = ${planted.subjectId}`),
    ).toBe(1);
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode,
      actorId: planted.actorId,
    });
    for (const table of [
      sql`SELECT count(*) AS n FROM accounts WHERE person_id = ${planted.subjectId}`,
      sql`SELECT count(*) AS n FROM account_roles WHERE person_id = ${planted.subjectId}`,
      sql`SELECT count(*) AS n FROM sessions WHERE person_id = ${planted.subjectId}`,
      sql`SELECT count(*) AS n FROM login_throttle WHERE code_hmac = ${hash}`,
    ]) {
      expect(await count(table)).toBe(0);
    }
  });

  it('audits the erasure in the same commit, and leaves every earlier audit row unchanged', async () => {
    const planted = await plant();
    const before = await allAudit();
    expect(before.length).toBeGreaterThan(0);
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode,
      actorId: planted.actorId,
    });
    const after = await allAudit();
    expect(after.slice(0, before.length)).toEqual(before);
    const added = after.slice(before.length);
    expect(added).toEqual([
      {
        id: expect.any(Number),
        action: mode === 'anonymise' ? 'person.anonymised' : 'person.deleted',
        actor_id: planted.actorId,
        subject_id: planted.subjectId,
        details:
          '{"participants":["accounts","audit","mfa","erasure","restore","attendance","guardianships","enrollments","section-teachers","students"]}',
      },
    ]);
    // The audit table holds IDs only: no name, code or hash ever reached it.
    const dump = JSON.stringify(after);
    for (const value of planted.values) expect(dump).not.toContain(value);
  });
});

describe('anonymise versus hard delete of subject history', () => {
  it('anonymise keeps the subject rows linked with their free text cleared', async () => {
    const planted = await plant();
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode: 'anonymise',
      actorId: planted.actorId,
    });
    const rows = await attendanceOf('student_id', planted.subjectId);
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.comment)).toEqual([null, null]);
    expect(rows.every((row) => row.student_id === planted.subjectId)).toBe(true);
  });

  it('hard delete removes the subject rows', async () => {
    const planted = await plant();
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode: 'hard_delete',
      actorId: planted.actorId,
    });
    expect(await attendanceOf('student_id', planted.subjectId)).toEqual([]);
  });

  it('after a hard delete the ID appears only in the tombstone, the audit log and declared actor columns', async () => {
    const planted = await plant();
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode: 'hard_delete',
      actorId: planted.actorId,
    });
    const hits = await findValue(planted.subjectId, await userTables());
    const allowed = new Set([
      'people.id',
      'audit_log.actor_id',
      'audit_log.subject_id',
      // A finished request: an opaque ID, deleted after a day (D-107).
      'erasure_requests.person_id',
      // As above, of a restore (D-131).
      'access_requests.person_id',
      'access_requests.other_id',
      'zz_test_attendance.marked_by',
    ]);
    expect(hits.filter((hit) => !allowed.has(`${hit.table}.${hit.column}`))).toEqual([]);
    // The allowances are real: the ID is in every allowed place that should hold it.
    const found = new Set(hits.map((hit) => `${hit.table}.${hit.column}`));
    expect([...found].sort()).toEqual(
      [
        'audit_log.actor_id',
        'audit_log.subject_id',
        'access_requests.other_id',
        'access_requests.person_id',
        'erasure_requests.person_id',
        'people.id',
        'zz_test_attendance.marked_by',
      ].sort(),
    );
  });
});

describe('the plant reaches every declared column, so a clean scan means something', () => {
  it('puts the person in every subject and actor column, and a marker in every free-text column', async () => {
    const planted = await plant();
    const tables = await userTables();
    const idHits = new Set(
      (await findValue(planted.subjectId, tables)).map((hit) => `${hit.table}.${hit.column}`),
    );
    const valueHits = new Set<string>();
    for (const value of planted.values) {
      for (const hit of await findValue(value, tables)) valueHits.add(`${hit.table}.${hit.column}`);
    }
    const missing: string[] = [];
    for (const participant of withHistory) {
      for (const column of participant.columns) {
        if (column.kind === 'reference') continue;
        const key = `${column.table}.${column.column}`;
        if (!idHits.has(key)) missing.push(`${participant.name}: no planted row in ${key}`);
        for (const text of column.freeText ?? []) {
          const textKey = `${column.table}.${text}`;
          if (!valueHits.has(textKey)) missing.push(`${participant.name}: no marker in ${textKey}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('the scans detect what they are meant to detect (canaries)', () => {
  it('finds a marker planted in a table no participant covers', async () => {
    const canary = marker('canary');
    await sharedDb.run(sql`INSERT INTO zz_test_orphan (note, ref) VALUES (${canary}, NULL)`);
    expect(await findValue(canary, await userTables())).toEqual([
      { table: 'zz_test_orphan', column: 'note' },
    ]);
  });

  it('finds an undeclared person-ID column that has no foreign key', async () => {
    const planted = await plant();
    await sharedDb.run(
      sql`INSERT INTO zz_test_orphan (note, ref) VALUES (NULL, ${planted.subjectId})`,
    );
    await erasureService(withHistory).run({
      personId: planted.subjectId,
      mode: 'hard_delete',
      actorId: planted.actorId,
    });
    const hits = await findValue(planted.subjectId, await userTables());
    expect(hits).toContainEqual({ table: 'zz_test_orphan', column: 'ref' });
  });

  it('leaves a finding when a participant is missing from the erasure', async () => {
    const planted = await plant();
    // The real participants only: the test history table is not covered, as if a module forgot.
    await erasureService(realParticipants).run({
      personId: planted.subjectId,
      mode: 'anonymise',
      actorId: planted.actorId,
    });
    expect(await findValue(planted.comments.subject, await userTables())).toEqual([
      { table: 'zz_test_attendance', column: 'comment' },
    ]);
  });
});
