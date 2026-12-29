// The enrollment module's batches (T1.3a). It owns no table yet: the statements come from the owners.
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';

export type BatchStatement = SqlStatement;

export function createEnrollmentRepository(db: Database) {
  return {
    /** `personId` while every condition holds, else NULL: the audit entry's guard (D-120). */
    personWhile: (personId: string, isNew: SqlStatement, live: SqlStatement): SqlStatement =>
      sql`(SELECT ${personId} WHERE ${isNew} AND ${live})`,

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),
  };
}
