// A keyring that lost a key still in use (T0.8d, D-107): the fault is ours, so the answer is 503 for
// any code, nothing is charged, the log names the key ID, and the other ways in keep working.
// Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { hotp } from '../../platform/crypto/totp.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, type Fixture } from '../../testing/accounts-fixture.workerd.ts';
import { send } from '../../testing/harness.ts';
import {
  assertionBody,
  bootstrappedAdmin,
  challengeOf,
  enrolledAdmin,
  openStep,
} from '../../testing/mfa-fixture.workerd.ts';

const newKey = () => btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const before = createFixture();

/** The same app and database after `t1` (or `r1`) was dropped from its ring. */
const without = (ring: 'mfaTotpKeys' | 'mfaRecoveryKeys'): Fixture =>
  createFixture(undefined, [], { config: { ...before.config, [ring]: `new1:${newKey()}` } });

const post = (fx: Fixture, path: string, pendingToken: string, code: string) =>
  send(fx.app, `/api/auth/mfa${path}`, { body: { code }, pendingToken });
const bodyOf = async (response: Response) => (await response.json()) as Record<string, unknown>;

const throttleOf = (fx: Fixture, personId: string) =>
  fx.db.all(
    sql`SELECT consecutive_failures AS failures FROM mfa_state WHERE person_id = ${personId}`,
    z.object({ failures: z.number() }),
  );
const keyEvents = (fx: Fixture) =>
  fx.events().filter(({ event }) => event === 'auth.mfa_key_unknown');

describe('an app code whose key is gone', () => {
  it('answers 503 for a right, a wrong and a malformed code, and charges none of them', async () => {
    const admin = await enrolledAdmin(before);
    const fx = without('mfaTotpKeys');
    const step = await openStep(fx, admin.account);
    const charged = await throttleOf(fx, admin.account.personId);
    for (const code of [await hotp(admin.secret, admin.confirmedStep + 1), '000000', 'abcdef']) {
      const response = await post(fx, '/totp', step, code);
      expect(response.status).toBe(503);
      expect(await bodyOf(response)).toMatchObject({ code: 'service_unavailable' });
    }
    expect(await throttleOf(fx, admin.account.personId)).toEqual(charged);
    expect(keyEvents(fx)).toHaveLength(3);
    expect(keyEvents(fx)[0]).toMatchObject({ level: 'error', ring: 'totp', keyId: 't1' });
  });

  it('leaves the passkey and the recovery codes working', async () => {
    const admin = await enrolledAdmin(before);
    const fx = without('mfaTotpKeys');
    const step = await openStep(fx, admin.account);
    const options = await bodyOf(
      await send(fx.app, '/api/auth/mfa/passkey/options', { method: 'POST', pendingToken: step }),
    );
    const assertion = await assertionBody(
      admin.authenticator,
      challengeOf(options as { challenge: string }),
    );
    const signedIn = await send(fx.app, '/api/auth/mfa/passkey', {
      body: assertion,
      pendingToken: step,
    });
    expect(signedIn.status).toBe(200);

    const other = await enrolledAdmin(before);
    const used = await post(
      fx,
      '/code',
      await openStep(fx, other.account),
      other.recoveryCodes[0] ?? '',
    );
    // 202: the recovery code opened a new enrolment.
    expect(used.status).toBe(202);
  });

  it('answers 503 in an enrolment that was begun under the lost key', async () => {
    const account = await bootstrappedAdmin(before);
    const step = await openStep(before, account);
    const staged = await bodyOf(
      await send(before.app, '/api/auth/mfa/enroll/totp', { method: 'POST', pendingToken: step }),
    );
    expect(staged['secret']).toBeTypeOf('string');
    const fx = without('mfaTotpKeys');
    for (const code of ['000000', 'abcdef']) {
      expect((await post(fx, '/enroll/totp/confirm', step, code)).status).toBe(503);
    }
  });
});

describe('a recovery code whose key is gone', () => {
  it('is refused like a wrong code, and the log names the key; the app code still works', async () => {
    const admin = await enrolledAdmin(before);
    const fx = without('mfaRecoveryKeys');
    const step = await openStep(fx, admin.account);
    const refused = await post(fx, '/code', step, admin.recoveryCodes[0] ?? '');
    expect(refused.status).toBe(401);
    expect(await bodyOf(refused)).toMatchObject({ code: 'invalid_credentials' });
    expect(keyEvents(fx)).toEqual([expect.objectContaining({ ring: 'recovery', keyId: 'r1' })]);
    const code = await hotp(admin.secret, admin.confirmedStep + 1);
    expect((await post(fx, '/totp', step, code)).status).toBe(200);
  });
});
