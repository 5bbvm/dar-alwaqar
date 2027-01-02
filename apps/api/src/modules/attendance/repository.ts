// Attendance's persistence (T2.2): `attendance`. The session's own row belongs to the calendar.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { type AttendanceStatus, STATUSES } from './model.ts';

export type BatchStatement = SqlStatement;

const MarkRow = z.object({
  studentId: z.string(),
  status: z.enum(STATUSES),
  version: z.number().int(),
});
export type Mark = z.infer<typeof MarkRow>;

const HeldSessionRow = z.object({
  sessionId: z.string(),
  sectionId: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
  status: z.enum(STATUSES),
});
/** One session of a student, with their status in it. */
export type HeldSession = z.infer<typeof HeldSessionRow>;

export function createAttendanceRepository(db: Database) {
  return {
    all: (conditions: readonly SqlStatement[]): SqlStatement =>
      conditions.reduce((left, right) => sql`${left} AND ${right}`),

    /** `id` while the condition holds, else NULL: the audit entry's guard (D-120). */
    subjectWhile: (id: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${id} WHERE ${onlyIf})`,

    async holds(condition: SqlStatement): Promise<boolean> {
      const row = await db.first(
        sql`SELECT ${condition} AS present`,
        z.object({ present: z.number() }),
      );
      return row?.present === 1;
    },

    /** The SELECT gives exactly these people: nobody is missing, and nobody new. */
    exactly: (people: SqlStatement, ids: readonly string[]): SqlStatement =>
      sql`(SELECT count(*) FROM (${people})) = ${ids.length}
          AND (SELECT count(*) FROM (${people})
               WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))) = ${ids.length}`,

    marksOf: (sessionId: string): Promise<Mark[]> =>
      db.all(
        sql`SELECT student_id AS studentId, status, version FROM attendance
            WHERE session_id = ${sessionId} ORDER BY student_id`,
        MarkRow,
      ),

    markOf: (sessionId: string, studentId: string): Promise<Mark | null> =>
      db.first(
        sql`SELECT student_id AS studentId, status, version FROM attendance
            WHERE session_id = ${sessionId} AND student_id = ${studentId}`,
        MarkRow,
      ),

    /** A student's sessions that have a status, the newest first, below `before`, while the condition holds. */
    historyOf: (
      studentId: string,
      onlyIf: SqlStatement,
      before: Pick<HeldSession, 'heldOn' | 'startsMinute'> | null,
      limit: number,
    ): Promise<HeldSession[]> =>
      db.all(
        sql`SELECT held.id AS sessionId, held.section_id AS sectionId, held.held_on AS heldOn,
              held.starts_minute AS startsMinute, mark.status
            FROM attendance AS mark JOIN class_sessions AS held ON held.id = mark.session_id
            WHERE mark.student_id = ${studentId} AND ${onlyIf}
              AND ${
                before === null
                  ? sql`1`
                  : sql`(held.held_on, held.starts_minute) < (${before.heldOn}, ${before.startsMinute})`
              }
            ORDER BY held.held_on DESC, held.starts_minute DESC LIMIT ${limit}`,
        HeldSessionRow,
      ),

    /** A condition: the student's status is still the one that was read; null: there is none. */
    markIs: (sessionId: string, studentId: string, version: number | null): SqlStatement =>
      version === null
        ? sql`NOT EXISTS (SELECT 1 FROM attendance
                          WHERE session_id = ${sessionId} AND student_id = ${studentId})`
        : sql`EXISTS (SELECT 1 FROM attendance WHERE session_id = ${sessionId}
                        AND student_id = ${studentId} AND version = ${version})`,

    /** A condition: the student has one of these statuses in the session. */
    hasStatus: (
      sessionId: string,
      studentId: string,
      statuses: readonly AttendanceStatus[],
    ): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM attendance WHERE session_id = ${sessionId}
                    AND student_id = ${studentId}
                    AND status IN (SELECT value FROM json_each(${JSON.stringify(statuses)})))`,

    /** A condition: one of the people a SELECT gives. */
    among: (id: string, people: SqlStatement): SqlStatement => sql`${id} IN (${people})`,

    correct: (
      sessionId: string,
      studentId: string,
      status: AttendanceStatus,
      now: number,
    ): SqlStatement =>
      sql`UPDATE attendance SET status = ${status}, version = version + 1, updated_at = ${now}
          WHERE session_id = ${sessionId} AND student_id = ${studentId}`,

    /** Of these pairs of a session and a student, those without a status. */
    unmarked: (pairs: readonly (readonly [string, string])[]) =>
      db.all(
        sql`SELECT pair.value ->> 0 AS sessionId, pair.value ->> 1 AS studentId
            FROM json_each(${JSON.stringify(pairs)}) AS pair
            WHERE NOT EXISTS (SELECT 1 FROM attendance
                              WHERE session_id = pair.value ->> 0 AND student_id = pair.value ->> 1)`,
        z.object({ sessionId: z.string(), studentId: z.string() }),
      ),

    /** A SELECT: everyone with a status in these sessions. */
    markedIn: (sessionIds: readonly string[]): SqlStatement =>
      sql`SELECT student_id FROM attendance
          WHERE session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))`,

    /** How many of `people` had each status in each session. */
    tally: (sessionIds: readonly string[], people: SqlStatement) =>
      db.all(
        sql`SELECT session_id AS sessionId, status, count(*) AS students FROM attendance
            WHERE session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))
              AND student_id IN (${people})
            GROUP BY session_id, status`,
        z.object({
          sessionId: z.string(),
          status: z.enum(STATUSES),
          students: z.number().int(),
        }),
      ),

    /** A SELECT: everyone marked absent in these sessions. */
    absentIn: (sessionIds: readonly string[]): SqlStatement =>
      sql`SELECT student_id FROM attendance
          WHERE session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))
            AND status = 'absent'`,

    /** Only the absent who are among `people`. */
    absences: (sessionIds: readonly string[], people: SqlStatement) =>
      db.all(
        sql`SELECT session_id AS sessionId, count(*) AS absent FROM attendance
            WHERE session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))
              AND status = 'absent' AND student_id IN (${people})
            GROUP BY session_id`,
        z.object({ sessionId: z.string(), absent: z.number().int() }),
      ),

    mark: (
      sessionId: string,
      marks: readonly { readonly studentId: string; readonly status: AttendanceStatus }[],
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO attendance (session_id, student_id, status, version, updated_at)
          SELECT ${sessionId}, value ->> 0, value ->> 1, 1, ${now}
          FROM json_each(${JSON.stringify(marks.map(({ studentId, status }) => [studentId, status]))})`,

    noneFrom: (studentId: string, day: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM attendance AS mark
                      JOIN class_sessions AS held ON held.id = mark.session_id
                      WHERE mark.student_id = ${studentId} AND held.held_on >= ${day})`,

    dayAfterLast: (studentId: string): SqlStatement =>
      sql`(SELECT date(max(held.held_on), '+1 day') FROM attendance AS mark
           JOIN class_sessions AS held ON held.id = mark.session_id
           WHERE mark.student_id = ${studentId})`,

    deleteOf: (studentId: string): SqlStatement =>
      sql`DELETE FROM attendance WHERE student_id = ${studentId}`,

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),
  };
}

export type AttendanceRepository = ReturnType<typeof createAttendanceRepository>;
