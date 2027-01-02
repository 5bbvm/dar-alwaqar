// Persistence for the `people` table.
import { z } from 'zod';
import type { Database } from '../../platform/db/database.ts';
import { isGuardAbort } from '../../platform/db/guard.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import {
  type EditablePerson,
  EditablePersonSchema,
  type Gender,
  type NameAndGender,
  NameAndGenderSchema,
  PAGE_SIZE,
  PageRowSchema,
  type PeoplePage,
  type PersonName,
  PersonNameSchema,
  PersonStatusRowSchema,
  type PersonSummary,
  PersonSummarySchema,
  type Tombstone,
  TombstoneSchema,
} from './model.ts';

const IdRow = z.object({ id: z.string() });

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

    /** A condition: this person is a student and has not been erased. */
    activeStudent: (personId: string): SqlStatement =>
      sql`EXISTS (SELECT 1 FROM students s JOIN people p ON p.id = s.person_id
                  WHERE s.person_id = ${personId} AND p.status = 'active')`,

    /** Of these people (a SELECT of their IDs), the ones who have not been erased. */
    activeAmong: (ids: SqlStatement): SqlStatement =>
      sql`SELECT id FROM people WHERE status = 'active' AND id IN (${ids})`,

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

    /**
     * A page of the active people among these IDs whose name contains `key`, and how many there are. One
     * statement, whatever the size: the IDs travel as one JSON array. The total comes back on a row of
     * its own when the page is empty.
     */
    async page(ids: readonly string[], key: string, offset: number): Promise<PeoplePage> {
      const rows = await db.all(
        sql`WITH found AS (
              SELECT id, full_name, search_key FROM people
              WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)}))
                AND status = 'active' AND instr(search_key, ${key}) > 0
            )
            SELECT t.total AS total, p.id AS id, p.full_name AS fullName
            FROM (SELECT count(*) AS total FROM found) t
            LEFT JOIN (SELECT * FROM found ORDER BY search_key, id
                       LIMIT ${PAGE_SIZE} OFFSET ${offset}) p
            ORDER BY p.search_key, p.id`,
        PageRowSchema,
      );
      return {
        total: rows[0]?.total ?? 0,
        people: rows.flatMap(({ id, fullName }) =>
          id === null || fullName === null ? [] : [{ id, fullName }],
        ),
      };
    },

    /** The active people with exactly this folded name; a few are enough for a warning. */
    sameName: (key: string, limit: number): Promise<PersonName[]> =>
      db.all(
        sql`SELECT id, full_name AS fullName FROM people
            WHERE search_key = ${key} AND status = 'active' ORDER BY id LIMIT ${limit}`,
        PersonNameSchema,
      ),

    /** The students among these IDs, or every student. */
    async studentIds(among: readonly string[] | null): Promise<string[]> {
      const rows = await db.all(
        among === null
          ? sql`SELECT person_id AS id FROM students`
          : sql`SELECT person_id AS id FROM students
                WHERE person_id IN (SELECT value FROM json_each(${JSON.stringify(among)}))`,
        IdRow,
      );
      return rows.map(({ id }) => id);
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

    namesAndGendersOf: (ids: readonly string[]): Promise<NameAndGender[]> =>
      db.all(
        sql`SELECT id, full_name AS fullName, gender FROM people
            WHERE id IN (SELECT value FROM json_each(${JSON.stringify(ids)})) AND status = 'active'`,
        NameAndGenderSchema,
      ),
  };
}
