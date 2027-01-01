// Attendance's erasure fixture (D-089, T2.2): the student was marked once. The row holds IDs and a status only.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const attendanceErasureFixture: ErasureFixture = {
  participant: 'attendance',
  async plant({ db, subjectId }) {
    const [section, session] = [randomId(), randomId()];
    await db.commit([
      sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
          VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${randomId()}, ${subjectId}, ${section}, '2025-01-01', '2025-02-01', 1, 1)`,
      sql`INSERT INTO class_sessions VALUES (${session}, ${section}, '2025-01-05', 960, 1050,
            'scheduled', 'submitted', 1, 1, 1)`,
      sql`INSERT INTO attendance VALUES (${session}, ${subjectId}, 'absent', 1, 1)`,
    ]);
    return [];
  },
};
