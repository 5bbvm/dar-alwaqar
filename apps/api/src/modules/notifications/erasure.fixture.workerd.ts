// The inbox's erasure fixture (D-089, T3.1): a notice about the person as a child, and one to them as a parent. The
// first link is the links' own fixture's, planted before this one. A notice holds IDs, a kind and times only.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const notificationsErasureFixture: ErasureFixture = {
  participant: 'notifications',
  async plant({ db, subjectId, actorId }) {
    const [section, session, child] = [randomId(), randomId(), randomId()];
    const notice = (personId: string, studentId: string) =>
      sql`INSERT INTO notifications VALUES (${randomId()}, ${personId}, 'absent', ${studentId}, ${session}, 1, 1, 1, NULL)`;
    await db.commit([
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at)
          VALUES (${child}, 'Synthetic Child', 'male', 'active', 1, 1)`,
      sql`INSERT INTO students (person_id, created_at) VALUES (${child}, 1)`,
      sql`INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (${child}, ${subjectId}, 1)`,
      sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
          VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      ...[subjectId, child].map(
        (
          student,
        ) => sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${randomId()}, ${student}, ${section}, '2025-05-01', '2025-06-01', 1, 1)`,
      ),
      sql`INSERT INTO class_sessions VALUES (${session}, ${section}, '2025-05-02', 960, 1050, 'scheduled',
            'submitted', 1, 1, 1)`,
      ...[subjectId, child].map(
        (student) => sql`INSERT INTO attendance VALUES (${session}, ${student}, 'absent', 1, 1)`,
      ),
      notice(actorId, subjectId),
      notice(subjectId, child),
    ]);
    return [];
  },
};
