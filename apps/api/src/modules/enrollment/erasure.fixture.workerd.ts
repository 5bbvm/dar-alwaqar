// The links' erasure fixture (D-089, T1.3b): the person to be erased is once the child and once the parent.
// The students' fixture, planted before this one, made them a student. The rows hold IDs and a time only.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const guardianshipsErasureFixture: ErasureFixture = {
  participant: 'guardianships',
  async plant({ db, subjectId, actorId }) {
    const child = randomId();
    await db.commit([
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
          VALUES (${child}, 'Synthetic Child', 'male', 'active', 1, 1)`,
      sql`INSERT INTO students (person_id, created_at) VALUES (${child}, 1)`,
      sql`INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (${subjectId}, ${actorId}, 1)`,
      sql`INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (${child}, ${subjectId}, 1)`,
    ]);
    return [];
  },
};
