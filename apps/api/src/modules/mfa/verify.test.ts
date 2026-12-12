// The verify step through the real routes (T0.5b, design §1.3, §3.10, R2), in workerd: TOTP and passkey
// logins, the replay guard, the MFA throttle, races that must open exactly one session, lazy re-sealing
// after a key rotation, and the statement budgets. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { hotp, totpStep } from '../../platform/crypto/totp.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionOfToken,
  sessionsOf,
} from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, send, tokenFrom } from '../../testing/harness.ts';
import {
  assertionBody,
  auditOf,
  challengeOf,
  clearMfaDelay,
  countRows,
  type EnrolledAdmin,
  enrolledAdmin,
  mfaStateOf,
  openStep,
} from '../../testing/mfa-fixture.workerd.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';

const fx = createFixture();

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

const totp = (pendingToken: string, code: string) =>
  send(fx.app, '/api/auth/mfa/totp', { body: { code }, pendingToken });

/** A code for a step the enrolment did not use (its confirm recorded the current step). */
const nextCode = (admin: EnrolledAdmin) => hotp(admin.secret, admin.confirmedStep + 1);

async function passkeyOptions(pendingToken: string) {
  const response = await send(fx.app, '/api/auth/mfa/passkey/options', {
    method: 'POST',
    pendingToken,
  });
  return { response, body: await json(response) };
}

const passkey = (pendingToken: string, body: unknown) =>
  send(fx.app, '/api/auth/mfa/passkey', { body, pendingToken });

describe('the verify step with TOTP', () => {
  it('opens an admin session, swaps the cookies and audits the login (D-091)', async () => {
    const admin = await enrolledAdmin(fx);
    const login = await fx.login(admin.account.loginCode, PASSWORD);
    expect(await json(login)).toEqual({ stage: 'verify', factors: ['totp', 'passkey', 'code'] });
    const pendingToken = await openStep(fx, admin.account);

    const response = await totp(pendingToken, await nextCode(admin));
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await json(response)).toMatchObject({
      personId: admin.account.personId,
      activeRole: 'admin',
    });
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies.some((cookie) => cookie.startsWith('__Host-mfa=;'))).toBe(true);
    const session = await sessionOfToken(fx.db, tokenFrom(response) ?? '');
    expect(session).toMatchObject({ person_id: admin.account.personId, active_role: 'admin' });
    expect(session?.mfa_at).not.toBeNull();
    expect(session?.absolute_expires_at).toBe((session?.mfa_at ?? 0) + 7 * 86_400_000);
    expect(await countRows(fx.db, 'mfa_pending', admin.account.personId)).toBe(0);
    const audit = (await auditOf(fx.db, admin.account.personId)).filter(
      (row) => row.action === 'mfa.login_totp',
    );
    expect(audit).toEqual([
      { action: 'mfa.login_totp', actor_id: admin.account.personId, details: '{}' },
    ]);
  });

  it('accepts Arabic-Indic digits and spaces', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const arabic = [...(await nextCode(admin))]
      .map((digit) => String.fromCodePoint(0x660 + Number(digit)))
      .join(' ');
    expect((await totp(pendingToken, arabic)).status).toBe(200);
  });

  it('refuses a replayed code, and the code the enrolment confirm used', async () => {
    const admin = await enrolledAdmin(fx);
    const confirmed = await hotp(admin.secret, admin.confirmedStep);
    let pendingToken = await openStep(fx, admin.account);
    const refused = await totp(pendingToken, confirmed);
    expect(refused.status).toBe(401);
    expect(await json(refused)).toMatchObject({ code: 'invalid_credentials' });
    // A wrong code keeps the step and its cookie.
    expect(refused.headers.get('set-cookie')).toBeNull();
    const code = await nextCode(admin);
    expect((await totp(pendingToken, code)).status).toBe(200);
    pendingToken = await openStep(fx, admin.account);
    expect((await totp(pendingToken, code)).status).toBe(401);
  });

  it('opens exactly one session and one audit entry from parallel uses of one code (R2)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    await fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${admin.account.personId}`);
    const code = await nextCode(admin);
    const responses = await Promise.all(Array.from({ length: 6 }, () => totp(pendingToken, code)));
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    // The losers were charged before checking: refused, or delayed once past the free attempts.
    for (const response of responses.filter((r) => r.status !== 200)) {
      expect([401, 429]).toContain(response.status);
    }
    expect(await countRows(fx.db, 'sessions', admin.account.personId)).toBe(1);
    const logins = (await auditOf(fx.db, admin.account.personId)).filter(
      (row) => row.action === 'mfa.login_totp',
    );
    expect(logins).toHaveLength(1);
  });

  it('opens exactly one session when two steps race with consecutive codes', async () => {
    const admin = await enrolledAdmin(fx);
    await fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${admin.account.personId}`);
    const first = await openStep(fx, admin.account);
    const second = await openStep(fx, admin.account);
    const responses = await Promise.all([
      totp(first, await hotp(admin.secret, admin.confirmedStep + 1)),
      totp(second, await hotp(admin.secret, admin.confirmedStep + 1)),
    ]);
    expect(responses.filter((response) => response.status === 200)).toHaveLength(1);
    expect(await countRows(fx.db, 'sessions', admin.account.personId)).toBe(1);
    // Every step of the person ended with the session.
    expect(await countRows(fx.db, 'mfa_pending', admin.account.personId)).toBe(0);
  });

  it('refuses TOTP while recovering: only a code completes that step', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    await fx.db.run(
      sql`UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${admin.account.personId}`,
    );
    expect((await totp(pendingToken, await nextCode(admin))).status).toBe(401);
  });

  it('re-seals a secret under the current key after a rotation (design §3.6)', async () => {
    const admin = await enrolledAdmin(fx);
    const oldRing = fx.config.mfaTotpKeys;
    const newKey = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
    const rotated = createFixture(undefined, [], {
      config: {
        mfaTotpKeys: `t2:${newKey},${oldRing}`,
        mfaRecoveryKeys: fx.config.mfaRecoveryKeys,
      },
    });
    const KeyRow = z.object({ key_id: z.string() });
    const keyOf = () =>
      fx.db.first(
        sql`SELECT key_id FROM mfa_totp WHERE person_id = ${admin.account.personId}`,
        KeyRow,
      );
    expect(await keyOf()).toEqual({ key_id: 't1' });
    const pendingToken = await openStep(rotated, admin.account);
    const response = await send(rotated.app, '/api/auth/mfa/totp', {
      body: { code: await nextCode(admin) },
      pendingToken,
    });
    expect(response.status).toBe(200);
    expect(await keyOf()).toEqual({ key_id: 't2' });
    // The re-sealed secret still opens under the new ring (the replay guard is moved back for this).
    await fx.db.run(
      sql`UPDATE mfa_totp SET last_used_step = 0 WHERE person_id = ${admin.account.personId}`,
    );
    const again = await openStep(rotated, admin.account);
    const later = await send(rotated.app, '/api/auth/mfa/totp', {
      body: { code: await hotp(admin.secret, totpStep(Date.now())) },
      pendingToken: again,
    });
    expect(later.status).toBe(200);
  });
});

describe('the MFA throttle (design §3.10)', () => {
  it('charges before checking: 3 free failures, then a delay, and a success resets it', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      expect((await totp(pendingToken, '000000')).status).toBe(401);
    }
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ consecutive_failures: 3 });
    expect((await mfaStateOf(fx.db, personId))?.delay_until).toBeGreaterThan(Date.now());
    // Delayed: even the right code is not checked.
    const delayed = await totp(pendingToken, await nextCode(admin));
    expect(delayed.status).toBe(429);
    expect(Number(delayed.headers.get('retry-after'))).toBeGreaterThanOrEqual(59);
    await clearMfaDelay(fx.db, personId);
    expect((await totp(pendingToken, await nextCode(admin))).status).toBe(200);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({
      consecutive_failures: 0,
      delay_until: 0,
    });
  });

  it('is not reset by a correct password, nor by opening a step (S17)', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    expect((await totp(pendingToken, '000000')).status).toBe(401);
    expect((await totp(pendingToken, '000000')).status).toBe(401);
    await openStep(fx, admin.account);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ consecutive_failures: 2 });
  });

  it('writes one mfa.failure_pattern entry at ten failures in a window, and only one a day', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    for (let attempt = 1; attempt <= 12; attempt += 1) {
      await clearMfaDelay(fx.db, personId);
      expect((await totp(pendingToken, '000000')).status).toBe(401);
    }
    const patterns = (await auditOf(fx.db, personId)).filter(
      (row) => row.action === 'mfa.failure_pattern',
    );
    expect(patterns).toHaveLength(1);
    expect(JSON.parse(patterns[0]?.details ?? '{}')).toMatchObject({
      factor: 'totp',
      windowFailures: 10,
    });
  });

  it('does not charge passkey failures', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const stranger = await createSoftAuthenticator();
    expect(
      (
        await passkey(
          pendingToken,
          await assertionBody(stranger, challengeOf(body as { challenge: string })),
        )
      ).status,
    ).toBe(401);
    expect(await mfaStateOf(fx.db, admin.account.personId)).toMatchObject({
      consecutive_failures: 0,
    });
  });
});

describe('the verify step with a passkey', () => {
  it('offers the confirmed passkeys and requires user verification (L3-7.2-s1)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { response, body } = await passkeyOptions(pendingToken);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(body).toMatchObject({
      rpId: 'app.test',
      userVerification: 'required',
      timeout: 300_000,
    });
    expect(String(body['challenge'])).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(body['allowCredentials']).toEqual([
      { type: 'public-key', id: expect.any(String), transports: ['internal'] },
    ]);
  });

  it('opens a session, updates the counter, and writes no audit row (L3-7.2-s24, L3-7.2-s25)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const response = await passkey(
      pendingToken,
      await assertionBody(admin.authenticator, challengeOf(body as { challenge: string }), {
        signCount: 7,
      }),
    );
    expect(response.status).toBe(200);
    expect(response.headers.getSetCookie()).toHaveLength(2);
    const session = await sessionOfToken(fx.db, tokenFrom(response) ?? '');
    expect(session?.mfa_at).not.toBeNull();
    const Counter = z.object({ sign_count: z.number(), last_used_at: z.number().nullable() });
    expect(
      await fx.db.first(
        sql`SELECT sign_count, last_used_at FROM mfa_passkeys WHERE person_id = ${admin.account.personId}`,
        Counter,
      ),
    ).toMatchObject({ sign_count: 7, last_used_at: expect.any(Number) });
    expect((await auditOf(fx.db, admin.account.personId)).map((row) => row.action)).toEqual([
      'mfa.enrolled',
    ]);
  });

  it('uses each challenge once, even when the first assertion failed (L3-7.2-s11)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const challenge = challengeOf(body as { challenge: string });
    const bad = await assertionBody(admin.authenticator, challenge, {
      origin: 'https://evil.test',
    });
    expect((await passkey(pendingToken, bad)).status).toBe(401);
    const good = await assertionBody(admin.authenticator, challenge);
    expect((await passkey(pendingToken, good)).status).toBe(401);
  });

  it.each([
    ['a wrong origin', { origin: 'https://other.test' }],
    ['a wrong RP ID hash', { rpIdHash: new Uint8Array(32) }],
    ['no user verification', { flags: 0x01 }],
    ['another user handle', { userHandle: new Uint8Array(16) }],
    ['a signature over other bytes', { signOver: new Uint8Array([1, 2, 3]) }],
  ])('refuses %s', async (_label, overrides) => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const response = await passkey(
      pendingToken,
      await assertionBody(
        admin.authenticator,
        challengeOf(body as { challenge: string }),
        overrides,
      ),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ code: 'invalid_credentials' });
    expect(await countRows(fx.db, 'mfa_pending', admin.account.personId)).toBe(1);
  });

  it('refuses a counter that does not move forward, and logs it', async () => {
    const admin = await enrolledAdmin(fx);
    let pendingToken = await openStep(fx, admin.account);
    let options = await passkeyOptions(pendingToken);
    expect(
      (
        await passkey(
          pendingToken,
          await assertionBody(
            admin.authenticator,
            challengeOf(options.body as { challenge: string }),
            {
              signCount: 9,
            },
          ),
        )
      ).status,
    ).toBe(200);
    pendingToken = await openStep(fx, admin.account);
    options = await passkeyOptions(pendingToken);
    const before = fx.lines.length;
    const response = await passkey(
      pendingToken,
      await assertionBody(admin.authenticator, challengeOf(options.body as { challenge: string }), {
        signCount: 9,
      }),
    );
    expect(response.status).toBe(401);
    const events = fx.lines
      .slice(before)
      .map((line) => JSON.parse(line) as Record<string, unknown>);
    expect(events.some((event) => event['event'] === 'auth.passkey_counter_rollback')).toBe(true);
    expect(
      events.some(
        (event) => event['event'] === 'auth.mfa_failed' && event['webauthn'] === 'counter_rollback',
      ),
    ).toBe(true);
  });

  it('refuses an unknown credential: the lookup is by rawId among this person’s passkeys (L3-7.2-s6)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const stranger = await createSoftAuthenticator();
    const response = await passkey(
      pendingToken,
      await assertionBody(stranger, challengeOf(body as { challenge: string })),
    );
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ code: 'invalid_credentials' });
  });

  it('refuses a passkey of another person, and an RS256 passkey works like ES256 (L3-7.2-s5, L3-7.2-s6)', async () => {
    const admin = await enrolledAdmin(fx, -257);
    const other = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    let { body } = await passkeyOptions(pendingToken);
    expect(
      (
        await passkey(
          pendingToken,
          await assertionBody(other.authenticator, challengeOf(body as { challenge: string })),
        )
      ).status,
    ).toBe(401);
    ({ body } = await passkeyOptions(pendingToken));
    expect(
      (
        await passkey(
          pendingToken,
          await assertionBody(admin.authenticator, challengeOf(body as { challenge: string })),
        )
      ).status,
    ).toBe(200);
  });

  it('refuses an id that differs from rawId', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const request = await assertionBody(
      admin.authenticator,
      challengeOf(body as { challenge: string }),
    );
    const response = await passkey(pendingToken, {
      credential: { ...request.credential, id: 'AAAA' },
    });
    expect(response.status).toBe(401);
    // The refused body spent the challenge: the real assertion cannot use it (L3-7.2-s11).
    expect((await passkey(pendingToken, request)).status).toBe(401);
  });

  it('accepts the standard browser serialisation of an assertion (L3-7.2-s3)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const request = await assertionBody(
      admin.authenticator,
      challengeOf(body as { challenge: string }),
    );
    const response = await passkey(pendingToken, {
      credential: {
        ...request.credential,
        authenticatorAttachment: null,
        clientExtensionResults: {},
      },
    });
    expect(response.status).toBe(200);
  });

  it('refuses a body that is not an assertion response, before any work (L3-7.2-s3)', async () => {
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const { body } = await passkeyOptions(pendingToken);
    const request = await assertionBody(
      admin.authenticator,
      challengeOf(body as { challenge: string }),
    );
    const { signature: _dropped, ...withoutSignature } = request.credential.response;
    for (const credential of [
      { ...request.credential, response: withoutSignature },
      { ...request.credential, type: 'password' },
      { ...request.credential, extra: 'x' },
    ]) {
      const response = await passkey(pendingToken, { credential });
      expect(response.status).toBe(400);
    }
    // The challenge was not spent by the refused bodies: the real assertion still signs in.
    expect((await passkey(pendingToken, request)).status).toBe(200);
  });
});

describe('no secret reaches the logs', () => {
  it('logs no TOTP code, secret, challenge, recovery code or credential bytes', async () => {
    const before = fx.lines.length;
    const admin = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const code = await nextCode(admin);
    await totp(pendingToken, '000000');
    await totp(pendingToken, code);
    const logged = fx.lines.slice(before).join('\n');
    expect(logged).not.toContain(code);
    for (const recovery of admin.recoveryCodes) expect(logged).not.toContain(recovery);
    expect(logged).not.toContain(
      btoa(String.fromCharCode(...admin.authenticator.credentialId)).slice(0, 20),
    );
  });
});

// Measured and pinned at T0.5b P6 (design §6): a fixed number of statements per request, whatever
// the data. A change must be deliberate and justified in review.
const BUDGET_OPTIONS = { reads: 4, writes: 1 };
const BUDGET_PASSKEY = { reads: 6, writes: 5 };
const BUDGET_CODE = { reads: 3, writes: 10 };

describe('statement budgets (design §6)', () => {
  it('signs in with TOTP in a fixed number of statements', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], {
      appDb: recorder.db,
      config: { mfaTotpKeys: fx.config.mfaTotpKeys, mfaRecoveryKeys: fx.config.mfaRecoveryKeys },
    });
    const admin = await enrolledAdmin(recorded);
    const pendingToken = await openStep(recorded, admin.account);
    recorder.reads.length = 0;
    recorder.writes.length = 0;
    const response = await send(recorded.app, '/api/auth/mfa/totp', {
      body: { code: await nextCode(admin) },
      pendingToken,
    });
    expect(response.status).toBe(200);
    // Guard: the step and the account (2 reads); the charge (1); the state (1); the account for the
    // session (1); the final batch (5); the user's name (1).
    expect({ reads: recorder.reads.length, writes: recorder.writes.length }).toEqual({
      reads: 5,
      writes: 6,
    });
    expect(await sessionsOf(fx.db, admin.account.personId)).toHaveLength(2);
  });

  it('offers a passkey challenge and signs in with a passkey in fixed numbers of statements', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], {
      appDb: recorder.db,
      config: { mfaTotpKeys: fx.config.mfaTotpKeys, mfaRecoveryKeys: fx.config.mfaRecoveryKeys },
    });
    const count = async (request: () => Promise<Response>, status: number) => {
      recorder.reads.length = 0;
      recorder.writes.length = 0;
      expect((await request()).status).toBe(status);
      return { reads: recorder.reads.length, writes: recorder.writes.length };
    };
    const admin = await enrolledAdmin(recorded);
    const pendingToken = await openStep(recorded, admin.account);
    let challenge = '';
    const options = await count(async () => {
      const response = await send(recorded.app, '/api/auth/mfa/passkey/options', {
        method: 'POST',
        pendingToken,
      });
      challenge = String(((await response.clone().json()) as { challenge: string }).challenge);
      return response;
    }, 200);
    const request = await assertionBody(admin.authenticator, challengeOf({ challenge }));
    const signIn = await count(
      () => send(recorded.app, '/api/auth/mfa/passkey', { body: request, pendingToken }),
      200,
    );
    expect({ options, signIn }).toEqual({ options: BUDGET_OPTIONS, signIn: BUDGET_PASSKEY });
  });

  it('opens an enrolment with a recovery code in a fixed number of statements', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], {
      appDb: recorder.db,
      config: { mfaTotpKeys: fx.config.mfaTotpKeys, mfaRecoveryKeys: fx.config.mfaRecoveryKeys },
    });
    const count = async (request: () => Promise<Response>, status: number) => {
      recorder.reads.length = 0;
      recorder.writes.length = 0;
      expect((await request()).status).toBe(status);
      return { reads: recorder.reads.length, writes: recorder.writes.length };
    };
    const admin = await enrolledAdmin(recorded);
    const pendingToken = await openStep(recorded, admin.account);
    const used = await count(
      () =>
        send(recorded.app, '/api/auth/mfa/code', {
          body: { code: admin.recoveryCodes[0] },
          pendingToken,
        }),
      202,
    );
    expect(used).toEqual(BUDGET_CODE);
  });
});
