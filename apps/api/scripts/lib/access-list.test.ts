// Which access a restore gave back (T2.0b, D-131): every audit action is classified, only undone entries
// count, and the last one of each link, role, account or password decides.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../../src/modules/audit/model/actions.ts';
import { TAKEN_ROLES } from '../../src/modules/restore/model.ts';
import {
  ACCESS_EFFECTS,
  type AccessEntry,
  accessToTakeAway,
  parseEntry,
  parseSaved,
  savedText,
  undoneEntries,
} from './access-list.ts';

const [A, B, C] = ['a', 'b', 'c'].map((letter) => letter.repeat(32)) as [string, string, string];
let nextId = 0;
const entry = (action: string, subject: string, details: object = {}): AccessEntry => ({
  id: ++nextId,
  at: 5,
  action,
  subject,
  details: JSON.stringify(details),
});
const brief = (entries: readonly AccessEntry[]) =>
  accessToTakeAway(entries).map(({ action, personId, otherId, role }) =>
    [action, personId[0], otherId?.[0] ?? null, role].filter((part) => part !== null).join(' '),
  );

describe('the actions', () => {
  it('are all classified: a new one fails here until someone decides', () => {
    const noAccess = [
      'account.created',
      'person.updated',
      'student.created',
      'enrollment.started',
      'enrollment.transferred',
      'enrollment.ended',
      'closure.created',
      'closure.removed',
      'class_session.added',
      'class_session.cancelled',
      'class_session.restored',
      'attendance.submitted',
      'attendance.corrected',
      'evaluation.saved',
      'evaluation.corrected',
      'evaluation.removed',
      'assignment.replaced',
      'section.created',
      'section.updated',
      'section.schedule_changed',
      'section.archived',
      'admin.renamed',
      'account.failure_pattern',
      'session.role_switched',
      'person.anonymised',
      'person.deleted',
      'mfa.login_totp',
      'mfa.reset_by_peer',
      'mfa.cleared_after_restore',
      'mfa.enrolled',
      'mfa.recovery_used',
      'mfa.failure_pattern',
      'backup.downloaded',
      'settings.updated',
      'service.errors',
      'service.alert',
    ];
    expect([...Object.keys(ACCESS_EFFECTS), ...noAccess].sort()).toEqual(
      Object.keys(AUDIT_ACTIONS).sort(),
    );
  });

  it('are all in the runbook’s list of what a restore undoes', () => {
    const runbook = readFileSync(
      join(import.meta.dirname, '../../../../docs/operations/restore.md'),
      'utf8',
    );
    const [query = ''] = /SELECT occurred_at[\s\S]*?ORDER BY/.exec(runbook) ?? [];
    for (const action of Object.keys(ACCESS_EFFECTS)) expect(query).toContain(`'${action}'`);
  });

  it('read details that the registry accepts', () => {
    const samples: Record<string, object> = {
      'guardian.linked': { guardianId: B },
      'guardian.unlinked': { guardianId: B },
      'section.teacher_assigned': { teacherId: B },
      'section.teacher_removed': { teacherId: B },
      'account.role_granted': { role: 'parent' },
      'account.role_revoked': { role: 'parent' },
      'admin.roles_changed': { change: 'revoked', role: 'teacher' },
      'admin.added': { person: 'existing' },
      'account.password_changed': { wasForced: false },
      'mfa.break_glass': { origin: 'maintenance' },
    };
    for (const [action, read] of Object.entries(ACCESS_EFFECTS)) {
      const details = samples[action] ?? {};
      const registered = AUDIT_ACTIONS[action as keyof typeof AUDIT_ACTIONS];
      expect(registered.details.safeParse(details).success, action).toBe(true);
      const { role } = read(A, details as Record<string, unknown>).item;
      if (role !== null) expect(TAKEN_ROLES).toContain(role);
    }
  });
});

describe('what to take away', () => {
  it('names the link, the section, the role, the account and the password', () => {
    expect(
      brief([
        entry('guardian.unlinked', A, { guardianId: B }),
        entry('section.teacher_removed', C, { teacherId: B }),
        entry('account.role_revoked', A, { role: 'parent' }),
        entry('admin.roles_changed', B, { change: 'revoked', role: 'teacher' }),
        entry('admin.removed', A),
        entry('account.disabled', B),
        entry('account.password_reset', C),
      ]),
    ).toEqual([
      'unlink_guardian b a',
      'remove_teacher b c',
      'revoke_role a parent',
      'revoke_role b teacher',
      'revoke_role a admin',
      'disable_account b',
      'refuse_password c',
    ]);
  });

  it('follows the last entry of each, by ID and not by time', () => {
    const linkedAgain = [
      entry('guardian.unlinked', A, { guardianId: B }),
      entry('guardian.linked', A, { guardianId: B }),
      // Another child of the same parent.
      entry('guardian.unlinked', C, { guardianId: B }),
      entry('admin.disabled', A),
      entry('admin.enabled', A),
      entry('admin.added', C, { person: 'existing' }),
      entry('admin.removed', C),
    ];
    const expected = ['unlink_guardian b c', 'revoke_role c admin'];
    expect(brief(linkedAgain)).toEqual(expected);
    expect(brief([...linkedAgain].reverse()).sort()).toEqual([...expected].sort());
  });

  it('refuses an old password also when the account was enabled since', () => {
    expect(brief([entry('account.password_reset', A), entry('account.enabled', A)])).toEqual([
      'refuse_password a',
    ]);
  });

  it('counts only entries the restored log lost, also when it reuses their IDs', () => {
    const kept = entry('account.disabled', A);
    const lost = entry('account.disabled', B);
    const reused = { ...entry('account.disabled', C), id: lost.id };
    expect(undoneEntries([kept, lost], [kept, reused])).toEqual([lost]);
  });
});

describe('the file', () => {
  it('comes back as it was written', () => {
    const saved = {
      environment: 'staging',
      savedAt: 7,
      newest: { id: 9, at: 6, requestId: C },
      entries: [entry('guardian.unlinked', A, { guardianId: B })],
    };
    expect(parseSaved(savedText(saved))).toEqual(saved);
  });

  it.each([
    ['no JSON', '{'],
    ['another version', '{"v":2,"environment":"staging","savedAt":1,"newest":null,"entries":[]}'],
    ['no entries', '{"v":1,"environment":"staging","savedAt":1,"newest":null}'],
    ['no newest entry', '{"v":1,"environment":"staging","savedAt":1,"entries":[]}'],
  ])('is refused: %s', (_name, content) => {
    expect(() => parseSaved(content)).toThrow('not a file that access:save wrote');
  });

  it('is refused when its newest entry is none', () => {
    const content = '{"v":1,"environment":"staging","savedAt":1,"newest":{"id":1},"entries":[]}';
    expect(() => parseSaved(content)).toThrow('The newest entry does not have the expected form.');
  });

  it.each([
    ['an unknown action', { action: 'person.updated' }],
    ['an inherited name', { action: 'constructor' }],
    ['a subject that is no ID', { subject: 'SECRET' }],
    ['details that are no object', { details: '[]' }],
    ['details that are no JSON', { details: 'SECRET' }],
    ['a time that is no number', { at: '5' }],
  ])('an entry is refused without being quoted: %s', (_name, change) => {
    const value = { ...entry('account.disabled', A), ...change };
    expect(() => parseEntry(value)).toThrow(/^An entry does not have the expected form\.$/);
  });

  it.each([
    ['guardian.unlinked', {}],
    ['guardian.unlinked', { guardianId: 'SECRET' }],
    ['account.role_revoked', { role: 'student' }],
  ])('an entry whose details name nobody is refused: %s %j', (action, details) => {
    expect(() => accessToTakeAway([entry(action, A, details)])).toThrow(/^An entry/);
  });
});
