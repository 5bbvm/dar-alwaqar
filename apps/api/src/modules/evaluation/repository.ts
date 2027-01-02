// The evaluation's persistence (T2.4): `evaluations` and `assignments`. A text enters and leaves here only
// sealed; the service holds the keys.
import { z } from 'zod';
import type { Sealed } from '../../platform/crypto/keyring.ts';
import type { Database } from '../../platform/db/database.ts';
import { commitGuardedByAudit } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import type { Grades } from './model.ts';

export type BatchStatement = SqlStatement;

const GradeColumn = z.number().int().nullable();
const Given = z.object({
  memorization: GradeColumn,
  tajweed: GradeColumn,
  behavior: GradeColumn,
  keyId: z.string().nullable(),
  iv: z.string().nullable(),
  ciphertext: z.string().nullable(),
});
/** The note's three columns as one value. */
const withNote = <Row extends Pick<z.infer<typeof Given>, 'keyId' | 'iv' | 'ciphertext'>>({
  keyId,
  iv,
  ciphertext,
  ...row
}: Row) => ({
  ...row,
  note: keyId === null || iv === null || ciphertext === null ? null : { keyId, iv, ciphertext },
});
const EvaluationRow = Given.extend({ version: z.number().int() }).transform(withNote);
const GivenRow = Given.extend({ sessionId: z.string() }).transform(withNote);
export type StoredEvaluation = z.infer<typeof EvaluationRow>;

const SealedRow = z.object({ keyId: z.string(), iv: z.string(), ciphertext: z.string() });
const AssignmentRow = SealedRow.extend({ id: z.string() });

const NoteToMove = SealedRow.extend({ sessionId: z.string(), studentId: z.string() });
const AssignmentToMove = AssignmentRow.extend({ studentId: z.string() });
const KeyCount = z.object({ keyId: z.string(), texts: z.number().int() });
export type KeyCount = z.infer<typeof KeyCount>;

export function createEvaluationRepository(db: Database) {
  const at = (sessionId: string, studentId: string): SqlStatement =>
    sql`session_id = ${sessionId} AND student_id = ${studentId}`;
  const current = (studentId: string): SqlStatement =>
    sql`student_id = ${studentId} AND replaced_at IS NULL`;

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

    /** A condition: one of the people a SELECT gives. */
    isIn: (id: string, people: SqlStatement): SqlStatement => sql`${id} IN (${people})`,

    find: (sessionId: string, studentId: string): Promise<StoredEvaluation | null> =>
      db.first(
        sql`SELECT memorization, tajweed, behavior, note_key_id AS keyId, note_iv AS iv,
              note_ciphertext AS ciphertext, version
            FROM evaluations WHERE ${at(sessionId, studentId)}`,
        EvaluationRow,
      ),

    /** A student's evaluations in these sessions, while the condition holds (T3.3). */
    given: (studentId: string, sessionIds: readonly string[], onlyIf: SqlStatement) =>
      db.all(
        sql`SELECT session_id AS sessionId, memorization, tajweed, behavior, note_key_id AS keyId,
              note_iv AS iv, note_ciphertext AS ciphertext
            FROM evaluations WHERE student_id = ${studentId} AND ${onlyIf}
              AND session_id IN (SELECT value FROM json_each(${JSON.stringify(sessionIds)}))`,
        GivenRow,
      ),

    /** The current assignment and when it was given, while the condition holds (T3.3). */
    givenAssignment: (studentId: string, onlyIf: SqlStatement) =>
      db.first(
        sql`SELECT id, key_id AS keyId, iv, ciphertext, created_at AS givenAt FROM assignments
            WHERE ${current(studentId)} AND ${onlyIf}`,
        AssignmentRow.extend({ givenAt: z.number().int() }),
      ),

    async versionsIn(sessionId: string): Promise<ReadonlyMap<string, number>> {
      const rows = await db.all(
        sql`SELECT student_id AS id, version FROM evaluations WHERE session_id = ${sessionId}`,
        z.object({ id: z.string(), version: z.number().int() }),
      );
      return new Map(rows.map(({ id, version }) => [id, version]));
    },

    /** A condition: the evaluation is still the one that was read; null: there is none. */
    isAt: (sessionId: string, studentId: string, version: number | null): SqlStatement =>
      version === null
        ? sql`NOT EXISTS (SELECT 1 FROM evaluations WHERE ${at(sessionId, studentId)})`
        : sql`EXISTS (SELECT 1 FROM evaluations
                      WHERE ${at(sessionId, studentId)} AND version = ${version})`,

    insert: (
      sessionId: string,
      studentId: string,
      { memorization, tajweed, behavior }: Grades,
      note: Sealed | null,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO evaluations (session_id, student_id, memorization, tajweed, behavior,
            note_key_id, note_iv, note_ciphertext, version, updated_at)
          VALUES (${sessionId}, ${studentId}, ${memorization}, ${tajweed}, ${behavior},
            ${note?.keyId ?? null}, ${note?.iv ?? null}, ${note?.ciphertext ?? null}, 1, ${now})`,

    update: (
      sessionId: string,
      studentId: string,
      { memorization, tajweed, behavior }: Grades,
      note: Sealed | null,
      now: number,
    ): SqlStatement =>
      sql`UPDATE evaluations
          SET memorization = ${memorization}, tajweed = ${tajweed}, behavior = ${behavior},
            note_key_id = ${note?.keyId ?? null}, note_iv = ${note?.iv ?? null},
            note_ciphertext = ${note?.ciphertext ?? null}, version = version + 1, updated_at = ${now}
          WHERE ${at(sessionId, studentId)}`,

    remove: (sessionId: string, studentId: string): SqlStatement =>
      sql`DELETE FROM evaluations WHERE ${at(sessionId, studentId)}`,

    currentAssignment: (studentId: string) =>
      db.first(
        sql`SELECT id, key_id AS keyId, iv, ciphertext FROM assignments WHERE ${current(studentId)}`,
        AssignmentRow,
      ),

    /** A condition: the student's current assignment is still this one; null: there is none. */
    currentIs: (studentId: string, id: string | null): SqlStatement =>
      id === null
        ? sql`NOT EXISTS (SELECT 1 FROM assignments WHERE ${current(studentId)})`
        : sql`EXISTS (SELECT 1 FROM assignments WHERE ${current(studentId)} AND id = ${id})`,

    unknownAssignment: (id: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM assignments WHERE id = ${id})`,

    replaceCurrent: (studentId: string, now: number): SqlStatement =>
      sql`UPDATE assignments SET replaced_at = ${now} WHERE ${current(studentId)}`,

    assign: (
      id: string,
      studentId: string,
      { keyId, iv, ciphertext }: Sealed,
      now: number,
    ): SqlStatement =>
      sql`INSERT INTO assignments (id, student_id, key_id, iv, ciphertext, created_at, replaced_at)
          VALUES (${id}, ${studentId}, ${keyId}, ${iv}, ${ciphertext}, ${now}, NULL)`,

    /** Anonymising: the grades stay without a name, and every text goes. */
    eraseTexts: (studentId: string, now: number): SqlStatement[] => [
      sql`DELETE FROM evaluations WHERE student_id = ${studentId}
            AND coalesce(memorization, tajweed, behavior) IS NULL`,
      sql`UPDATE evaluations SET note_key_id = NULL, note_iv = NULL, note_ciphertext = NULL,
            version = version + 1, updated_at = ${now}
          WHERE student_id = ${studentId} AND note_key_id IS NOT NULL`,
      sql`DELETE FROM assignments WHERE student_id = ${studentId}`,
    ],

    deleteOf: (studentId: string): SqlStatement[] => [
      sql`DELETE FROM evaluations WHERE student_id = ${studentId}`,
      sql`DELETE FROM assignments WHERE student_id = ${studentId}`,
    ],

    /** How many texts each key but this one still seals. Reads only those rows, by their index. */
    sealedByOthers: (keyId: string): Promise<KeyCount[]> =>
      db.all(
        sql`SELECT keyId, count(*) AS texts FROM (
              SELECT note_key_id AS keyId FROM evaluations WHERE note_key_id < ${keyId}
              UNION ALL SELECT note_key_id FROM evaluations WHERE note_key_id > ${keyId}
              UNION ALL SELECT key_id FROM assignments WHERE key_id < ${keyId}
              UNION ALL SELECT key_id FROM assignments WHERE key_id > ${keyId}
            ) GROUP BY keyId ORDER BY keyId`,
        KeyCount,
      ),

    notesSealedBy: (keyId: string, limit: number) =>
      db.all(
        sql`SELECT session_id AS sessionId, student_id AS studentId, note_key_id AS keyId,
              note_iv AS iv, note_ciphertext AS ciphertext
            FROM evaluations WHERE note_key_id = ${keyId} LIMIT ${limit}`,
        NoteToMove,
      ),

    assignmentsSealedBy: (keyId: string, limit: number) =>
      db.all(
        sql`SELECT id, student_id AS studentId, key_id AS keyId, iv, ciphertext
            FROM assignments WHERE key_id = ${keyId} LIMIT ${limit}`,
        AssignmentToMove,
      ),

    /** The same text under another key. Nothing happens if the text changed since it was read. */
    moveNote: (
      { sessionId, studentId, keyId, iv }: z.infer<typeof NoteToMove>,
      next: Sealed,
    ): SqlStatement =>
      sql`UPDATE evaluations SET note_key_id = ${next.keyId}, note_iv = ${next.iv},
            note_ciphertext = ${next.ciphertext}
          WHERE ${at(sessionId, studentId)} AND note_key_id = ${keyId} AND note_iv = ${iv}`,

    moveAssignment: (
      { id, keyId, iv }: z.infer<typeof AssignmentToMove>,
      next: Sealed,
    ): SqlStatement =>
      sql`UPDATE assignments SET key_id = ${next.keyId}, iv = ${next.iv}, ciphertext = ${next.ciphertext}
          WHERE id = ${id} AND key_id = ${keyId} AND iv = ${iv}`,

    /** False when the guard did not hold, and then nothing was written. */
    commit: (statements: readonly SqlStatement[]): Promise<boolean> =>
      commitGuardedByAudit(db, statements),

    /** The job's batch, which has no audit entry: no text changes. How many rows moved. */
    async move(statements: readonly SqlStatement[]): Promise<number> {
      if (statements.length === 0) return 0;
      return (await db.commit(statements)).reduce((sum, changed) => sum + changed, 0);
    },
  };
}
