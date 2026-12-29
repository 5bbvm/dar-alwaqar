// Persistence for the `people` table.
import type { Database } from '../../platform/db/database.ts';
import { isGuardAbort } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import {
  type EditablePerson,
  EditablePersonSchema,
  type Gender,
  type PersonName,
  PersonNameSchema,
  PersonStatusRowSchema,
  type PersonSummary,
  PersonSummarySchema,
  type Tombstone,
  TombstoneSchema,
} from './model.ts';

export interface PersonRow {
  readonly id: string;
  readonly fullName: string;
  readonly gender: Gender;
  readonly now: number;
}

/** A condition another module's repository built, for a batch here (D-107, D-120). */
export type PersonCondition = SqlStatement;
export type ErasureCondition = PersonCondition;

/** Whether the erasure's batch was rolled back because its audit entry had no subject (R1). */
export const isSubjectAbort = (error: unknown): boolean =>
  isGuardAbort(error, 'audit_log.subject_id');

export function createPeopleRepository(db: Database) {
  return {
    insert: (person: PersonRow): SqlStatement =>
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
          VALUES (${person.id}, ${person.fullName}, ${person.gender}, 'active', ${person.now}, ${person.now})`,

    /** Makes a person of the same batch a student. */
    insertStudent: (personId: string, now: number): SqlStatement =>
      sql`INSERT INTO students (person_id, created_at) VALUES (${personId}, ${now})`,

    deleteStudent: (personId: string): SqlStatement =>
      sql`DELETE FROM students WHERE person_id = ${personId}`,

    /** A condition: nobody has, or ever had, this ID. */
    neverExisted: (id: string): SqlStatement =>
      sql`NOT EXISTS (SELECT 1 FROM people WHERE id = ${id})`,

    findEditable(id: string): Promise<EditablePerson | null> {
      return db.first(
        sql`SELECT full_name AS fullName, gender, version FROM people
            WHERE id = ${id} AND status = 'active'`,
        EditablePersonSchema,
      );
    },

    /** The person's ID while they are active, at this version and `onlyIf` holds; else NULL (D-120). */
    idAtVersion: (id: string, version: number, onlyIf: SqlStatement): SqlStatement =>
      sql`(SELECT id FROM people
           WHERE id = ${id} AND status = 'active' AND version = ${version} AND ${onlyIf})`,

    update: (person: PersonRow): SqlStatement =>
      sql`UPDATE people SET full_name = ${person.fullName}, gender = ${person.gender},
                            version = version + 1, updated_at = ${person.now}
          WHERE id = ${person.id} AND status = 'active'`,

    commit: (statements: readonly SqlStatement[]): Promise<readonly number[]> =>
      db.commit(statements),

    /**
     * The person's erasure, guarded: it changes the row only while the status is still the legal
     * predecessor (`active`). Name and gender are cleared, as the table's CHECK requires.
     */
    markErased: (
      id: string,
      from: 'active',
      to: 'anonymised' | 'deleted',
      now: number,
    ): SqlStatement =>
      sql`UPDATE people SET status = ${to}, full_name = NULL, gender = NULL, erased_at = ${now},
                            updated_at = ${now}
          WHERE id = ${id} AND status = ${from}`,

    /**
     * A scalar subselect that yields the person's ID only if the erasure above took effect (the status
     * is the target and `erased_at` is this batch's time). The erasure's audit entry uses it as its
     * subject: if the guarded UPDATE changed nothing, the subselect is NULL, NOT NULL aborts the
     * batch, and D1 rolls every participant's statements back (R1).
     * `onlyIf` adds the caller's own condition, read at the same point (D-107).
     */
    erasedPersonId: (
      id: string,
      status: 'anonymised' | 'deleted',
      now: number,
      onlyIf: SqlStatement = sql`1`,
    ): SqlStatement =>
      sql`(SELECT id FROM people
           WHERE id = ${id} AND status = ${status} AND erased_at = ${now} AND ${onlyIf})`,

    findSummary(id: string): Promise<PersonSummary | null> {
      return db.first(
        sql`SELECT id, full_name AS fullName, gender, status FROM people WHERE id = ${id}`,
        PersonSummarySchema,
      );
    },

    /** Every erased person's row (D-107). */
    tombstones(): Promise<Tombstone[]> {
      return db.all(
        sql`SELECT id AS personId, status AS erasedAs, erased_at AS erasedAt FROM people
            WHERE status <> 'active' ORDER BY erased_at, id`,
        TombstoneSchema,
      );
    },

    /** The status of each of these people that has a row (D-107). */
    statusesOf(ids: readonly string[]) {
      return db.all(
        sql`SELECT id, status FROM people
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))`,
        PersonStatusRowSchema,
      );
    },

    /**
     * The names of the active people among these IDs, in one statement (the IDs travel as one JSON
     * array). Erased people have no name, so they are left out.
     */
    namesOf(ids: readonly string[]): Promise<PersonName[]> {
      return db.all(
        sql`SELECT id, full_name AS fullName FROM people
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) AND status = 'active'`,
        PersonNameSchema,
      );
    },
  };
}
