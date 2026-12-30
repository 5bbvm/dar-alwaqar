// The links' and the enrolments' erasure fixtures (D-089, T1.3b, T1.4). In the links' the person to be erased is once the child and once the parent.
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

/** An ended stay and an open one. The rows hold IDs, days and times only. */
export const enrollmentsErasureFixture: ErasureFixture = {
  participant: 'enrollments',
  async plant({ db, subjectId }) {
    const section = randomId();
    await db.commit([
      sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
          VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${randomId()}, ${subjectId}, ${section}, '2026-01-01', '2026-02-01', 1, 1)`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at)
          VALUES (${randomId()}, ${subjectId}, ${section}, '2026-02-01', 1)`,
    ]);
    return [];
  },
};
