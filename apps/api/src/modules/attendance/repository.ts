// Attendance's persistence (T2.2): `attendance`. The session's own row belongs to the calendar.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { type AttendanceStatus, STATUSES } from './model.ts';

export type BatchStatement = SqlStatement;

const MarkRow = z.object({ studentId: z.string(), status: z.enum(STATUSES) });
export type Mark = z.infer<typeof MarkRow>;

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
        sql`SELECT student_id AS studentId, status FROM attendance
            WHERE session_id = ${sessionId} ORDER BY student_id`,
        MarkRow,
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
