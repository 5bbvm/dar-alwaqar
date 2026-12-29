// Persistence for `audit_log` and `audit_notice_marks`. The log is append-only (D-087), so this file
// holds exactly one INSERT into it and no UPDATE or DELETE. Its one reader is the security notices
// (T0.5b), through the `(action, id)` index of migration 0005. The notice marks are ordinary
// person-linked rows, deleted by erasure.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import type { SubjectType } from './model/actions.ts';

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
 * The admin's notice mark, created when their MFA activates (design §3.8): it starts at the newest
 * entry, so a new admin does not start with the center's history. A mark that exists is kept, so an
 * admin re-enrolling after a recovery sees what happened meanwhile. Written only while `onlyIf` holds;
 * the scalar MAX keeps the SELECT from yielding a row on its own.
 */
export function initNoticeMark(personId: string, now: number, onlyIf: SqlStatement): SqlStatement {
  return sql`INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at)
      SELECT ${personId}, COALESCE((SELECT MAX(id) FROM audit_log), 0), ${now}
      WHERE ${onlyIf}
      ON CONFLICT (person_id) DO NOTHING`;
}

/** Moves the mark forward to `to`; it never moves back. */
export function advanceNoticeMark(personId: string, to: number, now: number): SqlStatement {
  return sql`INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at)
      VALUES (${personId}, ${to}, ${now})
      ON CONFLICT (person_id) DO UPDATE
        SET seen_audit_id = MAX(seen_audit_id, excluded.seen_audit_id), updated_at = excluded.updated_at`;
}

const MarkRow = z.object({ seen: z.number() });
const TargetRow = z.object({ target: z.number().nullable() });
const NoticeRow = z.object({
  id: z.number(),
  action: z.string(),
  occurredAt: z.number(),
  actorId: z.string().nullable(),
  subjectId: z.string(),
  details: z.string(),
});
export type StoredNotice = z.infer<typeof NoticeRow>;

/** The notices reader (T0.5b). Reads only: the GET route writes nothing. */
export function createNoticeRepository(db: Database, actions: readonly string[]) {
  const notice = sql`action IN ${sql.list(actions)}`;
  return {
    /** The caller's mark, or null when they have none yet. */
    mark: async (personId: string): Promise<number | null> =>
      (
        await db.first(
          sql`SELECT seen_audit_id AS seen FROM audit_notice_marks WHERE person_id = ${personId}`,
          MarkRow,
        )
      )?.seen ?? null,

    /** Up to `limit` notices after `seen`, oldest first (index `audit_log_action_id`). */
    after: (seen: number, limit: number): Promise<StoredNotice[]> =>
      db.all(
        sql`SELECT id, action, occurred_at AS occurredAt, actor_id AS actorId,
                   subject_id AS subjectId, details
            FROM audit_log WHERE ${notice} AND id > ${seen} ORDER BY id LIMIT ${limit}`,
        NoticeRow,
      ),

    /**
     * Where a "seen up to `upTo`" may move the mark (plan B5): never past the `page`-th unseen notice,
     * nor past the newest unseen one, so a notice is never marked seen before it could be served.
     * Null when no notice is unseen.
     */
    clampedTarget: async (seen: number, upTo: number, page: number): Promise<number | null> =>
      (
        await db.first(
          sql`SELECT MIN(${upTo}, COALESCE(
                (SELECT id FROM audit_log WHERE ${notice} AND id > ${seen}
                  ORDER BY id LIMIT 1 OFFSET ${page - 1}),
                (SELECT MAX(id) FROM audit_log WHERE ${notice} AND id > ${seen}))) AS target`,
          TargetRow,
        )
      )?.target ?? null,

    /** Moves the caller's mark forward to `to` (never back). */
    advance: (personId: string, to: number, now: number): Promise<number> =>
      db.run(advanceNoticeMark(personId, to, now)),
  };
}

export type NoticeRepository = ReturnType<typeof createNoticeRepository>;

/** Erasure (D-089): the person's "last notice seen" mark. */
export function eraseNoticeMark(personId: string): SqlStatement {
  return sql`DELETE FROM audit_notice_marks WHERE person_id = ${personId}`;
}

/** When the newest entry of this action about this subject was written, or null. */
export async function lastEntryAt(
  db: Database,
  action: string,
  subjectId: string,
): Promise<number | null> {
  const row = await db.first(
    sql`SELECT MAX(occurred_at) AS at FROM audit_log WHERE action = ${action} AND subject_id = ${subjectId}`,
    z.object({ at: z.number().int().nullable() }),
  );
  return row?.at ?? null;
}

/**
 * A condition that holds while no `action` entry for `subjectId` is newer than `since`. It reads
 * `audit_log` through the `(subject_id, action)` index (migration 0005).
 */
export function noEntrySince(action: string, subjectId: string, since: number): SqlStatement {
  return sql`NOT EXISTS (SELECT 1 FROM audit_log
      WHERE action = ${action} AND subject_id = ${subjectId} AND occurred_at > ${since})`;
}

/**
 * A condition: `subject` (a column or a value) was added as an admin and has not finished enrolling since
 * (T1.3c). Entries are never changed or removed, so this holds after a break-glass and after a restore, when
 * the second-factor tables no longer tell a new admin from an enrolled one. Both count as finished here.
 */
export const adminSetupOpen = (subject: SqlStatement | string): SqlStatement =>
  sql`EXISTS (SELECT 1 FROM audit_log added
      WHERE added.subject_id = ${subject} AND added.action = 'admin.added'
        AND NOT EXISTS (SELECT 1 FROM audit_log later
          WHERE later.subject_id = ${subject} AND later.id > added.id
            AND later.action IN ('mfa.enrolled', 'mfa.break_glass', 'mfa.cleared_after_restore')))`;

export const findOpenSetups = (db: Database, ids: readonly string[]) =>
  db.all(
    sql`SELECT value AS personId FROM json_each(${JSON.stringify(ids)})
        WHERE ${adminSetupOpen(sql`value`)}`,
    z.object({ personId: z.string() }),
  );

const DigestRow = z.object({
  id: z.number().int(),
  occurredAt: z.number().int(),
  actorId: z.string().nullable(),
  action: z.string(),
  subjectType: z.string(),
  subjectId: z.string(),
  requestId: z.string(),
  details: z.string(),
});
export type DigestRow = z.infer<typeof DigestRow>;

/**
 * The digest's view of the log (T0.8e, D-109): a fixed list of columns, so a column added later does
 * not change the digest of old rows. Every row after `afterId`, oldest first.
 */
export function readAuditRowsAfter(db: Database, afterId: number): Promise<DigestRow[]> {
  return db.all(
    sql`SELECT id, occurred_at AS occurredAt, actor_id AS actorId, action,
               subject_type AS subjectType, subject_id AS subjectId, request_id AS requestId, details
        FROM audit_log WHERE id > ${afterId} ORDER BY id`,
    DigestRow,
  );
}
