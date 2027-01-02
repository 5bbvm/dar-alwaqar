import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { requireD1 } from '../../platform/db/binding.ts';
import { createDatabase } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  AUDIT_ACTIONS,
  type AuditEntryInput,
  auditEntry,
  createAuditErasure,
  erasureParticipantNames,
  noRecentFailurePattern,
} from './index.ts';
import { detail, details, isStructuredDetails } from './model/actions.ts';

const db = createDatabase(requireD1(env, 'DB'));
const binding = env.DB;
if (binding === undefined) throw new Error('The test D1 binding is missing.');

const REQUEST_ID = 'c'.repeat(32);
const scope = { trace: startTrace('http', REQUEST_ID) };
const hex = (char: string): string => char.repeat(32);
const HOUR = 3_600_000;

const StoredEntry = z.object({
  id: z.number(),
  occurred_at: z.number(),
  actor_id: z.string().nullable(),
  action: z.string(),
  subject_type: z.string(),
  subject_id: z.string(),
  request_id: z.string(),
  details: z.string(),
});

const rowsFor = (subjectId: string) =>
  db.all(
    sql`SELECT id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details
        FROM audit_log WHERE subject_id = ${subjectId} ORDER BY id`,
    StoredEntry,
  );

const passwordChanged = (subjectId: string): AuditEntryInput => ({
  action: 'account.password_changed',
  actorId: subjectId,
  subjectId,
  occurredAt: 1_000,
  details: { wasForced: true },
});

describe('the action registry', () => {
  it('registers only actions with an emitter, each about the subject its name says', () => {
    expect(Object.keys(AUDIT_ACTIONS).sort()).toEqual([
      'account.created',
      'account.disabled',
      'account.enabled',
      'account.failure_pattern',
      'account.password_changed',
      'account.password_reset',
      'account.role_granted',
      'account.role_revoked',
      'admin.added',
      'admin.disabled',
      'admin.enabled',
      'admin.reissued',
      'admin.removed',
      'admin.renamed',
      'admin.roles_changed',
      'assignment.replaced',
      'attendance.corrected',
      'attendance.submitted',
      'backup.downloaded',
      'class_session.added',
      'class_session.cancelled',
      'class_session.restored',
      'closure.created',
      'closure.removed',
      'enrollment.ended',
      'enrollment.started',
      'enrollment.transferred',
      'evaluation.corrected',
      'evaluation.removed',
      'evaluation.saved',
      'guardian.linked',
      'guardian.unlinked',
      'mfa.break_glass',
      'mfa.cleared_after_restore',
      'mfa.enrolled',
      'mfa.failure_pattern',
      'mfa.login_totp',
      'mfa.recovery_used',
      'mfa.reset_by_peer',
      'person.anonymised',
      'person.deleted',
      'person.updated',
      'section.archived',
      'section.created',
      'section.schedule_changed',
      'section.teacher_assigned',
      'section.teacher_removed',
      'section.updated',
      'service.alert',
      'service.errors',
      'session.role_switched',
      'settings.updated',
      'student.created',
    ]);
    // A component is the subject of the system's own notices only (D-109, answer 13).
    const others: Record<string, string> = {
      service: 'component',
      settings: 'settings',
      section: 'section',
      class_session: 'section',
      attendance: 'section',
      closure: 'closure',
      // One student's status, so the entry is found and kept as theirs.
      'attendance.corrected': 'person',
    };
    for (const [action, { subjectType }] of Object.entries(AUDIT_ACTIONS)) {
      expect(subjectType, action).toBe(
        others[action] ?? others[action.split('.')[0] ?? ''] ?? 'person',
      );
    }
  });

  it('builds every registered details schema only from the builders, strictly', () => {
    for (const [action, { details: schema }] of Object.entries(AUDIT_ACTIONS)) {
      expect(isStructuredDetails(schema), action).toBe(true);
    }
  });

  it('rejects a schema that carries free text, is not strict, or is not an object', () => {
    expect(isStructuredDetails(z.strictObject({ note: z.string() }))).toBe(false);
    expect(isStructuredDetails(z.strictObject({ note: z.string().max(5) }))).toBe(false);
    expect(isStructuredDetails(z.strictObject({ names: z.array(z.string()) }))).toBe(false);
    expect(isStructuredDetails(z.object({ ok: detail.bool() }))).toBe(false);
    expect(isStructuredDetails(z.string())).toBe(false);
    expect(isStructuredDetails(details({ ok: detail.bool(), when: detail.time() }))).toBe(true);
  });

  it('takes a day only as a day that exists', () => {
    expect(detail.day().safeParse('2027-01-04').success).toBe(true);
    for (const bad of ['2027-02-30', '4 January', '2027-1-4', '2027-01-04 Synthetic', '']) {
      expect(detail.day().safeParse(bad).success, bad).toBe(false);
    }
  });

  it('accepts machine names for erasure participants and refuses anything else', () => {
    expect(erasureParticipantNames(['accounts', 'audit'])).toEqual(['accounts', 'audit']);
    expect(erasureParticipantNames(['a-new-module'])).toEqual(['a-new-module']);
    for (const bad of ['Synthetic Name', '', 'UPPER', '1st', 'x'.repeat(33), 'a b']) {
      expect(() => erasureParticipantNames([bad])).toThrow('not a machine name');
    }
  });
});

describe('auditEntry', () => {
  it('records the entry with the request ID from the scope, the actor and the JSON details', async () => {
    const subject = hex('1');
    await db.commit([auditEntry(scope, passwordChanged(subject))]);
    expect(await rowsFor(subject)).toEqual([
      {
        id: expect.any(Number),
        occurred_at: 1_000,
        actor_id: subject,
        action: 'account.password_changed',
        subject_type: 'person',
        subject_id: subject,
        request_id: REQUEST_ID,
        details: '{"wasForced":true}',
      },
    ]);
  });

  it('records a system entry with no actor', async () => {
    const subject = hex('2');
    await db.commit([
      auditEntry(scope, {
        action: 'account.created',
        actorId: null,
        subjectId: subject,
        occurredAt: 5,
        details: { roles: ['admin'], mustChangePassword: true },
      }),
    ]);
    const [row] = await rowsFor(subject);
    expect(row?.actor_id).toBeNull();
    expect(JSON.parse(row?.details ?? '')).toEqual({ roles: ['admin'], mustChangePassword: true });
  });

  it('refuses details that do not match the action, before anything is written', () => {
    const bad = (details: unknown): AuditEntryInput =>
      ({ ...passwordChanged(hex('3')), details }) as AuditEntryInput;
    expect(() => auditEntry(scope, bad({}))).toThrow('wasForced (invalid_type)');
    expect(() => auditEntry(scope, bad({ wasForced: 'yes' }))).toThrow('invalid_type');
    // Strict: an extra key is rejected, never stored.
    expect(() => auditEntry(scope, bad({ wasForced: true, name: 'x' }))).toThrow(
      'unrecognized_keys',
    );
    expect(() => auditEntry(scope, bad(null))).toThrow('(root)');
  });

  it('refuses a value that is not an ID, an enum or a number where one is declared', () => {
    const entry = (details: unknown): AuditEntryInput =>
      ({
        action: 'session.role_switched',
        actorId: hex('4'),
        subjectId: hex('4'),
        occurredAt: 1,
        details,
      }) as AuditEntryInput;
    expect(() => auditEntry(scope, entry({ from: 'teacher', to: 'principal' }))).toThrow();
    expect(() => auditEntry(scope, entry({ from: 'teacher', to: 'student' }))).not.toThrow();
    const alert = (windowFailures: unknown): AuditEntryInput =>
      ({
        action: 'account.failure_pattern',
        actorId: null,
        subjectId: hex('4'),
        occurredAt: 1,
        details: { windowFailures, windowStartedAt: 1 },
      }) as AuditEntryInput;
    expect(() => auditEntry(scope, alert(1.5))).toThrow();
    expect(() => auditEntry(scope, alert(-1))).toThrow();
    expect(() => auditEntry(scope, alert('20'))).toThrow();
  });

  it('refuses a subject, actor or request ID that is not a 128-bit hex ID, so no name reaches the log', () => {
    const subject = hex('6');
    expect(() =>
      auditEntry(scope, { ...passwordChanged(subject), subjectId: 'Synthetic Name' }),
    ).toThrow('subjectId');
    expect(() => auditEntry(scope, { ...passwordChanged(subject), actorId: 'ABC' })).toThrow(
      'actorId',
    );
    expect(() =>
      auditEntry({ trace: startTrace('http', 'not-a-request-id') }, passwordChanged(subject)),
    ).toThrow('requestId');
    expect(() => auditEntry(scope, { ...passwordChanged(subject), actorId: null })).not.toThrow();
  });

  it('throws on an action that is not registered', () => {
    expect(() =>
      auditEntry(scope, {
        ...passwordChanged(hex('5')),
        action: 'account.locked',
      } as unknown as AuditEntryInput),
    ).toThrow('is not registered');
  });

  it('writes the entry only while the onlyIf condition holds', async () => {
    const subject = hex('6');
    const never = sql`1 = 0`;
    const always = sql`EXISTS (SELECT 1 FROM sqlite_master WHERE name = ${'audit_log'})`;
    expect(
      await db.commit([auditEntry(scope, passwordChanged(subject), { onlyIf: never })]),
    ).toEqual([0]);
    expect(await rowsFor(subject)).toEqual([]);
    expect(
      await db.commit([auditEntry(scope, passwordChanged(subject), { onlyIf: always })]),
    ).toEqual([1]);
    expect(await rowsFor(subject)).toHaveLength(1);
  });

  it('uses a subject subselect and aborts the whole batch when it yields NULL (R1)', async () => {
    const subject = hex('7');
    const insertPerson = sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
        VALUES (${subject}, ${'Synthetic Learner'}, ${'male'}, 'active', 1, 1)`;
    const exists = (id: string) => sql`(SELECT id FROM people WHERE id = ${id})`;
    await db.commit([
      insertPerson,
      auditEntry(scope, passwordChanged(subject), { subject: exists(subject) }),
    ]);
    expect(await rowsFor(subject)).toHaveLength(1);
    // The subselect finds nobody: NOT NULL aborts, and the person insert before it rolls back.
    const other = hex('8');
    await expect(
      db.commit([
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${other}, ${'Synthetic Learner'}, ${'male'}, 'active', 1, 1)`,
        auditEntry(scope, passwordChanged(other), { subject: exists(hex('9')) }),
      ]),
    ).rejects.toThrow(/NOT NULL/);
    expect(
      await db.first(sql`SELECT id FROM people WHERE id = ${other}`, z.object({ id: z.string() })),
    ).toBeNull();
  });

  it('suppresses a second failure-pattern entry for the same person inside 24 hours', async () => {
    const subject = hex('a');
    const now = 100 * HOUR;
    const alert = (at: number) =>
      auditEntry(
        scope,
        {
          action: 'account.failure_pattern',
          actorId: null,
          subjectId: subject,
          occurredAt: at,
          details: { windowFailures: 20, windowStartedAt: at - HOUR },
        },
        { onlyIf: noRecentFailurePattern(subject, at) },
      );
    expect(await db.commit([alert(now)])).toEqual([1]);
    expect(await db.commit([alert(now + 23 * HOUR)])).toEqual([0]);
    expect(await db.commit([alert(now + 24 * HOUR + 1)])).toEqual([1]);
    expect(await rowsFor(subject)).toHaveLength(2);
    // Another person is never suppressed by this one.
    expect(
      await db.commit([
        auditEntry(
          scope,
          {
            action: 'account.failure_pattern',
            actorId: null,
            subjectId: hex('b'),
            occurredAt: now,
            details: { windowFailures: 20, windowStartedAt: now },
          },
          { onlyIf: noRecentFailurePattern(hex('b'), now) },
        ),
      ]),
    ).toEqual([1]);
  });
});

describe('the audit table is append-only (D-087)', () => {
  it('refuses UPDATE and DELETE, alone and inside a batch', async () => {
    const subject = hex('c');
    await db.commit([auditEntry(scope, passwordChanged(subject))]);
    await expect(
      db.run(sql`UPDATE audit_log SET action = ${'tampered'} WHERE subject_id = ${subject}`),
    ).rejects.toThrow(/audit_log is append-only/);
    await expect(db.run(sql`DELETE FROM audit_log WHERE subject_id = ${subject}`)).rejects.toThrow(
      /audit_log is append-only/,
    );
    await expect(db.run(sql`DELETE FROM audit_log`)).rejects.toThrow(/append-only/);
    await expect(
      db.commit([
        auditEntry(scope, passwordChanged(hex('d'))),
        sql`DELETE FROM audit_log WHERE subject_id = ${subject}`,
      ]),
    ).rejects.toThrow(/append-only/);
    expect(await rowsFor(hex('d'))).toEqual([]);
    expect((await rowsFor(subject))[0]?.action).toBe('account.password_changed');
  });

  it('refuses INSERT OR REPLACE and REPLACE with an existing id, leaving the row unchanged', async () => {
    const subject = hex('e');
    await db.commit([auditEntry(scope, passwordChanged(subject))]);
    const stored = (await rowsFor(subject))[0];
    expect(stored).toBeDefined();
    const id = stored?.id ?? -1;
    // Raw SQL through the binding: the `sql` tag is used elsewhere, and this is the attack itself.
    for (const verb of ['INSERT OR REPLACE', 'REPLACE', 'INSERT']) {
      await expect(
        binding
          .prepare(
            `${verb} INTO audit_log (id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
             VALUES (?, 1, NULL, 'tampered', 'person', ?, ?, '{}')`,
          )
          .bind(id, subject, REQUEST_ID)
          .run(),
      ).rejects.toThrow(/append-only|UNIQUE/);
    }
    expect(await rowsFor(subject)).toEqual([stored]);
  });

  it('still accepts a normal insert and an explicit new id', async () => {
    const subject = hex('f');
    await db.commit([auditEntry(scope, passwordChanged(subject))]);
    await binding
      .prepare(
        `INSERT INTO audit_log (id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
         VALUES (?, 1, NULL, 'x', 'person', ?, ?, '{}')`,
      )
      .bind(987_654, subject, REQUEST_ID)
      .run();
    expect((await rowsFor(subject)).map((row) => row.action)).toEqual([
      'account.password_changed',
      'x',
    ]);
  });
});

describe('the audit table constrains what it stores', () => {
  const insert = (overrides: {
    actor?: string | null;
    details?: string;
    subject?: string | null;
  }) =>
    binding
      .prepare(
        `INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
         VALUES (1, ?, 'x', 'person', ?, ?, ?)`,
      )
      .bind(
        overrides.actor === undefined ? null : overrides.actor,
        overrides.subject === undefined ? 'd0'.repeat(16) : overrides.subject,
        REQUEST_ID,
        overrides.details ?? '{}',
      )
      .run();

  it('accepts a valid ID or no actor, and refuses a malformed actor ID', async () => {
    await insert({ actor: null });
    await insert({ actor: hex('a') });
    for (const actor of ['short', hex('A'), `${'a'.repeat(31)}g`, `${'a'.repeat(33)}`, '']) {
      await expect(insert({ actor }), actor).rejects.toThrow(/CHECK/);
    }
  });

  it('refuses details that are not JSON or longer than 1024 characters', async () => {
    await expect(insert({ details: 'not json' })).rejects.toThrow(/CHECK/);
    await expect(insert({ details: `{"a":"${'x'.repeat(1020)}"}` })).rejects.toThrow(/CHECK/);
    await insert({ details: `{"a":"${'x'.repeat(1000)}"}` });
  });

  it('requires a subject and a request ID', async () => {
    await expect(insert({ subject: null })).rejects.toThrow(/NOT NULL/);
  });
});

describe('the audit erasure participant', () => {
  it('declares the two log ID columns as references, and erases only the notice mark', async () => {
    const audit = createAuditErasure();
    expect(audit.name).toBe('audit');
    expect(audit.columns).toEqual([
      { table: 'audit_log', column: 'actor_id', kind: 'reference' },
      { table: 'audit_log', column: 'subject_id', kind: 'reference' },
      { table: 'audit_notice_marks', column: 'person_id', kind: 'subject' },
    ]);
    for (const statements of [await audit.anonymise(hex('1')), await audit.hardDelete(hex('1'))]) {
      expect(statements.map((statement) => statement.text)).toEqual([
        'DELETE FROM audit_notice_marks WHERE person_id = ?',
      ]);
      expect(statements.map((statement) => statement.params)).toEqual([[hex('1')]]);
    }
  });
});
