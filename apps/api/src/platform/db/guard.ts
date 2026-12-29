// Recognising a guard abort (T0.5b, design R2). A guarded batch takes a NOT NULL column's value from a
// subselect that yields NULL when the guard no longer holds; D1 then aborts the whole batch and rolls
// it back. Only that exact failure, on the named column, is a guard abort: every other database error
// stays an error. `guard.test.ts` pins D1's message for each guard column in use.

import type { Database } from './database.ts';
import type { SqlStatement } from './sql.ts';

/** A `table.column` name, as SQLite reports it. */
export type QualifiedColumn = `${string}.${string}`;

export type ConstraintKind = 'NOT NULL' | 'UNIQUE';

const COLUMN = /^[a-z_]+\.[a-z_]+$/;

/**
 * Whether `error` is D1's report of a `kind` constraint failing on exactly `column`. The column must
 * be followed by `: SQLITE_CONSTRAINT`, so a longer column name that starts the same never matches.
 */
export function isConstraintAbort(
  error: unknown,
  kind: ConstraintKind,
  column: QualifiedColumn,
): boolean {
  if (!COLUMN.test(column)) throw new Error('Not a table.column name.');
  if (!(error instanceof Error)) return false;
  return error.message.startsWith(
    `D1_ERROR: ${kind} constraint failed: ${column}: SQLITE_CONSTRAINT`,
  );
}

/** A guard abort: the NOT NULL failure of a guarded column. */
export const isGuardAbort = (error: unknown, column: QualifiedColumn): boolean =>
  isConstraintAbort(error, 'NOT NULL', column);

/**
 * Runs a batch whose audit entry carries the guard (D-120): false when the guard no longer held, so its
 * subject was NULL and nothing was written.
 */
export async function commitGuardedByAudit(
  db: Pick<Database, 'commit'>,
  statements: readonly SqlStatement[],
): Promise<boolean> {
  try {
    await db.commit(statements);
    return true;
  } catch (error) {
    if (isGuardAbort(error, 'audit_log.subject_id')) return false;
    throw error;
  }
}
