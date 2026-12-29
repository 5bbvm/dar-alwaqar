// The enrollment module's persistence: the `guardianships` table (T1.3b) and the batches that create a
// student. The person, the student and the audit statements come from the modules that own them.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';

export type BatchStatement = SqlStatement;

const LinkRow = z.object({ studentId: z.string(), guardianId: z.string() });
/** One child and one of their parents. */
export type Link = z.infer<typeof LinkRow>;

const LinkStateRow = z.object({ student: z.number(), linked: z.number() });

export function createEnrollmentRepository(db: Database) {
  const linked = ({ studentId, guardianId }: Link): SqlStatement =>
    sql`EXISTS (SELECT 1 FROM guardianships
                WHERE student_id = ${studentId} AND guardian_id = ${guardianId})`;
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
