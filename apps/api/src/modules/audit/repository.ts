// Persistence for `audit_log`. The table is append-only (D-087), so this file holds exactly one
// INSERT: there is no UPDATE, DELETE or SELECT because nothing reads the table yet. The first reader
// (the admin view, the T0.5b notices) adds its own query and the index it needs.
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import type { SubjectType } from './model.ts';

/** A statement an audit entry contributes to another module's batch (D-088). */
export type AuditStatement = SqlStatement;

export interface AuditRow {
  readonly occurredAt: number;
  readonly actorId: string | null;
  readonly action: string;
  readonly subjectType: SubjectType;
  /**
   * The subject's ID, or a scalar subselect that yields it. A subselect that yields NULL makes the
   * NOT NULL constraint abort the whole batch: erasure relies on that (R1).
   */
  readonly subjectId: string | SqlStatement;
  readonly requestId: string;
  /** JSON, already validated against the action's schema. */
  readonly details: string;
}

/**
 * The INSERT. With `onlyIf`, the row is written only while the condition holds (a deterministic
 * predicate the caller builds from its own tables); without it the row is always written.
 */
export function insertAuditRow(row: AuditRow, onlyIf?: SqlStatement): AuditStatement {
  return sql`INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details)
      SELECT ${row.occurredAt}, ${row.actorId}, ${row.action}, ${row.subjectType}, ${row.subjectId}, ${row.requestId}, ${row.details}
      WHERE ${onlyIf ?? sql`1 = 1`}`;
}

/**
 * A condition that holds while no `action` entry for `subjectId` is newer than `since`. It reads
 * `audit_log` in full: acceptable at most once per account per day (ROADMAP follow-up: cover
 * `(subject_id, action)` with the first reader's index).
 */
export function noEntrySince(action: string, subjectId: string, since: number): SqlStatement {
  return sql`NOT EXISTS (SELECT 1 FROM audit_log
      WHERE action = ${action} AND subject_id = ${subjectId} AND occurred_at > ${since})`;
}
