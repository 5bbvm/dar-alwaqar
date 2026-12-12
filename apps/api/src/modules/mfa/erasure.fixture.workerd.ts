// The mfa erasure fixture (D-089): plants every MFA row for the person to be erased: the state, a
// pending step, a confirmed TOTP secret and a staged one, a passkey and two codes. MFA holds no actor
// columns and no free text, so the planted values are the ones that could identify the person: the
// secret's ciphertext, the credential ID, the public key and a code HMAC. Synthetic data only.
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { randomId, randomToken } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import type { ErasureFixture } from '../../testing/erasure-fixture.ts';

export const mfaErasureFixture: ErasureFixture = {
  participant: 'mfa',
  async plant({ db, subjectId }) {
    const now = Date.now();
    const pendingHash = await sha256Hex(randomToken());
    const ciphertext = `synthetic-ciphertext-${randomToken()}`;
    const stagedCiphertext = `synthetic-staged-${randomToken()}`;
    const credentialId = `synthetic-credential-${randomToken()}`;
    const publicKey = `synthetic-cose-key-${randomToken()}`;
    const codeHmac = await sha256Hex(`synthetic-code-${randomToken()}`);
    await db.commit([
      sql`INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                                 window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${subjectId}, 'active', ${now}, 1, 0, ${now}, 1, NULL, ${now})`,
      sql`INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at)
          VALUES (${pendingHash}, ${subjectId}, 'verify', ${now}, ${now + 600_000})`,
      sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
          VALUES (${randomId()}, ${subjectId}, 'k1', 'synthetic-iv', ${ciphertext}, 0, ${now}, ${now})`,
      sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, enrol_id_hash)
          VALUES (${randomId()}, ${subjectId}, 'k1', 'synthetic-iv', ${stagedCiphertext}, 0, ${now}, ${pendingHash})`,
      sql`INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, transports,
                                    backup_eligible, backed_up, created_at)
          VALUES (${randomId()}, ${subjectId}, ${credentialId}, ${publicKey}, -7, 0, '["internal"]', 1, 1, ${now})`,
      sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at)
          VALUES (${randomId()}, ${subjectId}, 'recovery', ${codeHmac}, 'r1', ${now})`,
      sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at)
          VALUES (${randomId()}, ${subjectId}, 'enrolment', ${await sha256Hex(randomToken())}, 'r1', ${now}, ${now + 1e8})`,
    ]);
    return [pendingHash, ciphertext, stagedCiphertext, credentialId, publicKey, codeHmac];
  },
};
