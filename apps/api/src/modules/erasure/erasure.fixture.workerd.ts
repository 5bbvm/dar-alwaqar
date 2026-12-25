// The erasure requests' fixture (D-089): a request that names the person. It is a reference and stays.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const erasureRequestsFixture: ErasureFixture = {
  participant: 'erasure',
  async plant({ db, subjectId }) {
    await db.run(
      sql`INSERT INTO erasure_requests (id, kind, person_id, mode, created_at, expires_at, state, outcome, finished_at)
          VALUES (${randomId()}, 'erase', ${subjectId}, 'anonymise', 1, 2, 'done', 'erased', 3)`,
    );
    return [];
  },
};
