// The phones' erasure fixture (D-089, T3.2): one phone with a push that waits. The address must not survive anywhere.
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const pushErasureFixture: ErasureFixture = {
  participant: 'push',
  async plant({ db, subjectId }) {
    const [phone, marker] = [randomId(), randomId()];
    await db.commit([
      sql`INSERT INTO push_subscriptions (id, person_id, endpoint, vapid_key_id, registered_at)
          VALUES (${phone}, ${subjectId}, ${`https://fcm.googleapis.com/fcm/send/${marker}`}, 'synthetic', 1)`,
      sql`INSERT INTO push_outbox (subscription_id, not_before) VALUES (${phone}, 1)`,
    ]);
    return [marker];
  },
};
