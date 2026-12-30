// The assignments' erasure fixture (D-089, T1.2): the person to be erased teaches a section with someone
// else, whose row must stay. The rows hold IDs and a time only.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const sectionTeachersErasureFixture: ErasureFixture = {
  participant: 'section-teachers',
  async plant({ db, subjectId, actorId }) {
    const section = randomId();
    await db.commit([
      sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
          VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      ...[subjectId, actorId].map(
        (teacher) =>
          sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${section}, ${teacher}, 1)`,
      ),
    ]);
    return [];
  },
};
