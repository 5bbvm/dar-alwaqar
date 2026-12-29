// The students' erasure fixture (D-089): makes the person to be erased a student. The row holds an ID and a
// time only, so there is no value to look for; the tests check that it is kept or removed.
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const studentsErasureFixture: ErasureFixture = {
  participant: 'students',
  async plant({ db, subjectId }) {
    await db.commit([
      sql`INSERT INTO students (person_id, created_at) VALUES (${subjectId}, ${Date.now()})`,
    ]);
    return [];
  },
};
