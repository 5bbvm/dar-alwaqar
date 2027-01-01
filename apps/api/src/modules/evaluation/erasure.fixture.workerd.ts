// The evaluation's erasure fixture (D-089, T2.4): one evaluation with a grade, one with a note only, and two
// assignments. The markers stand where the sealed texts are: the scan looks for the stored value itself.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const evaluationErasureFixture: ErasureFixture = {
  participant: 'evaluation',
  async plant({ db, subjectId }) {
    const [section, graded, noted] = [randomId(), randomId(), randomId()];
    const marker = (name: string) => `SYNTHETIC-${name}-${randomId()}`;
    const texts = [marker('note'), marker('only-note'), marker('old'), marker('current')] as const;
    await db.commit([
      sql`INSERT INTO sections (id, name, gender, status, version, created_at, updated_at)
          VALUES (${section}, ${`Synthetic ${section}`}, 'male', 'active', 1, 1, 1)`,
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at)
          VALUES (${randomId()}, ${subjectId}, ${section}, '2025-03-01', '2025-04-01', 1, 1)`,
      ...[graded, noted].flatMap((session, index) => [
        sql`INSERT INTO class_sessions VALUES (${session}, ${section}, ${`2025-03-0${index + 2}`}, 960,
              1050, 'scheduled', 'submitted', 1, 1, 1)`,
        sql`INSERT INTO attendance VALUES (${session}, ${subjectId}, 'present', 1, 1)`,
      ]),
      sql`INSERT INTO evaluations VALUES (${graded}, ${subjectId}, 1, NULL, 2, 'n1', 'iv', ${texts[0]}, 1, 1)`,
      sql`INSERT INTO evaluations VALUES (${noted}, ${subjectId}, NULL, NULL, NULL, 'n1', 'iv', ${texts[1]}, 1, 1)`,
      sql`INSERT INTO assignments VALUES (${randomId()}, ${subjectId}, 'n1', 'iv', ${texts[2]}, 1, 2)`,
      sql`INSERT INTO assignments VALUES (${randomId()}, ${subjectId}, 'n1', 'iv', ${texts[3]}, 2, NULL)`,
    ]);
    return texts;
  },
};
