// Persistence for the `people` table.
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import { type Gender, type PersonSummary, PersonSummarySchema } from './model.ts';

export interface PersonRow {
  readonly id: string;
  readonly fullName: string;
  readonly gender: Gender;
  readonly now: number;
}

export function createPeopleRepository(db: Database) {
  return {
    async insert(person: PersonRow): Promise<void> {
      await db.run(
        sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
            VALUES (${person.id}, ${person.fullName}, ${person.gender}, 'active', ${person.now}, ${person.now})`,
      );
    },

    findSummary(id: string): Promise<PersonSummary | null> {
      return db.first(
        sql`SELECT id, full_name AS fullName, gender, status FROM people WHERE id = ${id}`,
        PersonSummarySchema,
      );
    },
  };
}
