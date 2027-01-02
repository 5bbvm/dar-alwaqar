// The enrollment module's persistence: `guardianships` (T1.3b), `enrollments` (T1.4) and the batches that
// create a student. The person, the student and the audit statements come from the modules that own them.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { type DatedStay, DatedStayRow, type Enrollment, EnrollmentRow } from './model.ts';

export type BatchStatement = SqlStatement;

const LinkRow = z.object({ studentId: z.string(), guardianId: z.string() });
/** One child and one of their parents. */
export type Link = z.infer<typeof LinkRow>;

const ENROLLMENT = sql`SELECT id, student_id AS studentId, section_id AS sectionId,
  starts_on AS startsOn, ends_on AS endsOn FROM enrollments`;
/** Covers a day or more. */
const REAL = sql`(ends_on IS NULL OR ends_on > starts_on)`;

const LinkStateRow = z.object({ student: z.number(), linked: z.number() });

export function createEnrollmentRepository(db: Database) {
  const linked = ({ studentId, guardianId }: Link): SqlStatement =>
    sql`EXISTS (SELECT 1 FROM guardianships
                WHERE student_id = ${studentId} AND guardian_id = ${guardianId})`;
  const enrolledOn = (sectionId: string, day: string): SqlStatement =>
    sql`SELECT student_id AS id FROM enrollments
        WHERE section_id = ${sectionId} AND starts_on <= ${day} AND (ends_on IS NULL OR ends_on > ${day})`;
  return {
    /** Every one of these conditions. */
    all: (conditions: readonly SqlStatement[]): SqlStatement =>
      conditions.reduce((left, right) => sql`${left} AND ${right}`),

    /** `personId` while the condition holds, else NULL: the audit entry's guard (D-120). */
    personWhile: (personId: string, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT ${personId} WHERE ${onlyIf})`,

    linked,
    notLinked: (link: Link): SqlStatement => sql`NOT ${linked(link)}`,

    /** A condition: nobody's parent. */
    hasNoChild: (guardianId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM guardianships WHERE guardian_id = ${guardianId})`,

    always: (): SqlStatement => sql`1`,

    /** Whether `student` (a condition) holds, and whether the two are linked. */
    async linkState(link: Link, student: SqlStatement) {
      const row = await db.first(
        sql`SELECT ${student} AS student, ${linked(link)} AS linked`,
        LinkStateRow,
      );
      return { student: row?.student === 1, linked: row?.linked === 1 };
    },

    link: ({ studentId, guardianId }: Link, now: number): SqlStatement =>
      sql`INSERT INTO guardianships (student_id, guardian_id, created_at)
          VALUES (${studentId}, ${guardianId}, ${now})`,

    currentLinks: (): SqlStatement => sql`SELECT student_id, guardian_id FROM guardianships`,

    unlink: ({ studentId, guardianId }: Link): SqlStatement =>
      sql`DELETE FROM guardianships WHERE student_id = ${studentId} AND guardian_id = ${guardianId}`,

    /** Every link the person is part of, as the child or as the parent. */
    unlinkEverywhere: (personId: string): SqlStatement[] => [
      sql`DELETE FROM guardianships WHERE student_id = ${personId}`,
      sql`DELETE FROM guardianships WHERE guardian_id = ${personId}`,
    ],

    /** Every link, the oldest first. */
    allLinks: (): Promise<Link[]> =>
      db.all(
        sql`SELECT student_id AS studentId, guardian_id AS guardianId FROM guardianships
            ORDER BY created_at, student_id, guardian_id`,
        LinkRow,
      ),

    /** The links of these people, as the child or as the parent, the oldest first. */
    linksOf: (ids: readonly string[]): Promise<Link[]> =>
      db.all(
        sql`WITH asked AS (SELECT value AS id FROM json_each(${JSON.stringify(ids)}))
            SELECT student_id AS studentId, guardian_id AS guardianId FROM guardianships
            WHERE student_id IN (SELECT id FROM asked) OR guardian_id IN (SELECT id FROM asked)
            ORDER BY created_at, student_id, guardian_id`,
        LinkRow,
      ),

    unknownEnrollment: (id: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM enrollments WHERE id = ${id})`,

    stillOpen: (id: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM enrollments WHERE id = ${id} AND ends_on IS NULL)`,

    /** The student is in no section on this day or on any later one. */
    freeFrom: (studentId: string, day: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM enrollments
                      WHERE student_id = ${studentId} AND ${REAL}
                        AND (ends_on IS NULL OR ends_on > ${day}))`,

    /** A SELECT: the students in the section on this day, erased ones too. */
    enrolledOn,

    studentsOn: async (sectionId: string, day: string): Promise<string[]> =>
      (await db.all(enrolledOn(sectionId, day), z.object({ id: z.string() }))).map(({ id }) => id),

    /** Nobody has an open enrolment in the section. */
    nobodyIn: (sectionId: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM enrollments WHERE section_id = ${sectionId} AND ends_on IS NULL)`,

    findEnrollment: (studentId: string, id: string): Promise<Enrollment | null> =>
      db.first(sql`${ENROLLMENT} WHERE id = ${id} AND student_id = ${studentId}`, EnrollmentRow),

    enrollmentsFrom: (day: string): Promise<Enrollment[]> =>
      db.all(
        sql`${ENROLLMENT} WHERE ${REAL} AND (ends_on IS NULL OR ends_on > ${day})
            ORDER BY starts_on, id`,
        EnrollmentRow,
      ),

    sectionFrom: (sectionId: string, day: string): Promise<Enrollment[]> =>
      db.all(
        sql`${ENROLLMENT} WHERE section_id = ${sectionId} AND ${REAL}
              AND (ends_on IS NULL OR ends_on > ${day})
            ORDER BY starts_on, id`,
        EnrollmentRow,
      ),

    /** Every stay that had not ended by this day, over ones too, the earliest first. */
    staysSince: (day: string): Promise<DatedStay[]> =>
      db.all(
        sql`SELECT id, student_id AS studentId, section_id AS sectionId, starts_on AS startsOn,
              ends_on AS endsOn, created_at AS createdAt
            FROM enrollments WHERE ${REAL} AND (ends_on IS NULL OR ends_on > ${day})
            ORDER BY starts_on, id`,
        DatedStayRow,
      ),

    staysIn: (sectionId: string): Promise<DatedStay[]> =>
      db.all(
        sql`SELECT id, student_id AS studentId, section_id AS sectionId, starts_on AS startsOn,
              ends_on AS endsOn, created_at AS createdAt
            FROM enrollments WHERE section_id = ${sectionId} AND ${REAL} ORDER BY starts_on, id`,
        DatedStayRow,
      ),

    enrollmentsOf: (studentId: string): Promise<Enrollment[]> =>
      db.all(
        sql`${ENROLLMENT} WHERE student_id = ${studentId} AND ${REAL} ORDER BY starts_on DESC`,
        EnrollmentRow,
      ),

    enroll: (
      { id, studentId, sectionId, startsOn }: Omit<Enrollment, 'endsOn'>,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
          VALUES (${id}, ${studentId}, ${sectionId}, ${startsOn}, ${now})`,

    endEnrollment: (id: string, day: string, now: number): SqlStatement =>
      sql`UPDATE enrollments SET ends_on = ${day}, ended_at = ${now} WHERE id = ${id}`,

    /**
     * Ends the student's open enrolment on this day, or on its first day if it has not begun, and never on or
     * before a day with attendance: `marked` is the day after the last one, or NULL.
     */
    endOpenOf: (studentId: string, day: string, marked: SqlStatement, now: number): SqlStatement =>
      sql`UPDATE enrollments
          SET ends_on = max(starts_on, ${day}, coalesce(${marked}, '')), ended_at = ${now}
          WHERE student_id = ${studentId} AND ends_on IS NULL`,

    deleteEnrollmentsOf: (studentId: string): SqlStatement =>
      sql`DELETE FROM enrollments WHERE student_id = ${studentId}`,

    async holds(condition: SqlStatement): Promise<boolean> {
      const row = await db.first(
        sql`SELECT ${condition} AS present`,
        z.object({ present: z.number() }),
      );
      return row?.present === 1;
    },

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),
  };
}

export type EnrollmentRepository = ReturnType<typeof createEnrollmentRepository>;
