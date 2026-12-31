// The access requests' fixture (D-089): one that names the person twice. It is a reference and stays.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const accessRequestsFixture: ErasureFixture = {
  participant: 'restore',
  async plant({ db, subjectId }) {
    await db.run(
      sql`INSERT INTO access_requests (id, action, person_id, other_id, state, requested_at, finished_at)
          VALUES (${randomId()}, 'unlink_guardian', ${subjectId}, ${subjectId}, 'done', 1, 2)`,
    );
    return [];
  },
};
