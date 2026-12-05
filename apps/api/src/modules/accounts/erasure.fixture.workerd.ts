// The accounts erasure fixture (D-089): plants an account for the person to be erased, with roles, a
// session and a throttle row. An account holds no actor columns and no free text, so the planted
// values are the ones that identify the person: the login code and the password hash. After the
// erasure the code lives only in `retired_login_codes`, which is the approved exception.
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { randomDigits, randomToken } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const accountsErasureFixture: ErasureFixture = {
  participant: 'accounts',
  async plant({ db, subjectId, hmac }) {
    const loginCode = randomDigits(8);
    const passwordHash = `$argon2id$synthetic$${randomToken()}`;
    const now = Date.now();
    await db.commit([
      sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
          VALUES (${subjectId}, ${loginCode}, ${passwordHash}, 0, 'active', ${now}, ${now})`,
      sql`INSERT INTO account_roles (person_id, role) VALUES (${subjectId}, 'student')`,
      sql`INSERT INTO account_roles (person_id, role) VALUES (${subjectId}, 'parent')`,
      sql`INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at)
          VALUES (${await sha256Hex(randomToken())}, ${subjectId}, 'student', ${now}, ${now}, ${now + 1e9}, ${now + 2e9}, ${now})`,
      sql`INSERT INTO login_throttle (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${await hmac(loginCode)}, 2, 0, ${now}, 2, NULL, ${now})`,
    ]);
    return [loginCode, passwordHash];
  },
};
