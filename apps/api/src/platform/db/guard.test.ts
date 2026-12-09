// Pins D1's exact constraint-failure text for every guard column the mfa module relies on (design R2,
// R5: the first test asserts the real text; if workerd ever reports it differently, guards stop being
// recognised and these tests fail before any route does).
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { requireD1 } from './binding.ts';
import { createDatabase } from './database.ts';
import { isConstraintAbort, isGuardAbort, type QualifiedColumn } from './guard.ts';
import { type SqlStatement, sql } from './sql.ts';

const db = createDatabase(requireD1(env, 'DB'));
const nobody = sql`(SELECT id FROM people WHERE id = ${'no-such-person'})`;

async function failureOf(statement: SqlStatement): Promise<unknown> {
  try {
    await db.commit([sql`SELECT 1`, statement]);
  } catch (error) {
    return error;
  }
  throw new Error('The statement did not fail.');
}

const guards: [QualifiedColumn, SqlStatement][] = [
  [
    'sessions.person_id',
    sql`INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at)
        SELECT ${'a'.repeat(64)}, ${nobody}, 'admin', 1, 1, 2, 2`,
  ],
  [
    'mfa_pending.person_id',
    sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
        VALUES (${'b'.repeat(64)}, ${nobody}, 'enroll', 1, 2)`,
  ],
  [
    'audit_log.subject_id',
    sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
        VALUES (1, NULL, 'x', 'person', ${nobody}, ${'c'.repeat(32)}, '{}')`,
  ],
];

describe('isGuardAbort against D1 in workerd', () => {
  it.each(guards)(
    'recognises the NOT NULL abort on %s, and only on that column',
    async (column, statement) => {
      const error = await failureOf(statement);
      expect((error as Error).message).toBe(
        `D1_ERROR: NOT NULL constraint failed: ${column}: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_NOTNULL)`,
      );
      expect(isGuardAbort(error, column)).toBe(true);
      for (const [other] of guards.filter(([name]) => name !== column)) {
        expect(isGuardAbort(error, other)).toBe(false);
      }
      expect(isConstraintAbort(error, 'UNIQUE', column)).toBe(false);
    },
  );

  it('recognises the UNIQUE failure of a credential ID', async () => {
    const person = 'f'.repeat(32);
    const row = (id: string) =>
      sql`INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, backup_eligible, backed_up, created_at)
          VALUES (${id}, ${person}, 'cred', 'key', -7, 0, 0, 0, 1)`;
    await db.commit([
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
          VALUES (${person}, 'Synthetic Admin', 'female', 'active', 1, 1)`,
      row('1'.repeat(32)),
    ]);
    const error = await failureOf(row('2'.repeat(32)));
    expect((error as Error).message).toBe(
      'D1_ERROR: UNIQUE constraint failed: mfa_passkeys.credential_id: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_UNIQUE)',
    );
    expect(isConstraintAbort(error, 'UNIQUE', 'mfa_passkeys.credential_id')).toBe(true);
    expect(isGuardAbort(error, 'mfa_passkeys.credential_id')).toBe(false);
  });

  it('never matches a longer column name that starts the same, or a non-error', () => {
    const error = new Error(
      'D1_ERROR: NOT NULL constraint failed: sessions.person_id_x: SQLITE_CONSTRAINT (extended: SQLITE_CONSTRAINT_NOTNULL)',
    );
    expect(isGuardAbort(error, 'sessions.person_id')).toBe(false);
    expect(
      isGuardAbort(
        'D1_ERROR: NOT NULL constraint failed: sessions.person_id: SQLITE_CONSTRAINT',
        'sessions.person_id',
      ),
    ).toBe(false);
    expect(() => isGuardAbort(error, 'sessions.person id' as QualifiedColumn)).toThrow();
  });
});
