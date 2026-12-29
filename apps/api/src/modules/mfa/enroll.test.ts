// First enrolment through the real routes (T0.5b, design §1.5, R2, R3, R5 S2), in workerd: both factors
// staged on the step, activation in the request that completes the second, exactly this step's two
// factors kept, ten recovery codes shown once, the session opened, every other step (and what it
// staged) deleted. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { fromHex, toBase32, toBase64Url } from '../../platform/crypto/encoding.ts';
import { hotp, totpStep } from '../../platform/crypto/totp.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, sessionOfToken } from '../../testing/accounts-fixture.workerd.ts';
import {
  recordingDatabase,
  seedMfaState,
  seedPending,
  send,
  tokenFrom,
} from '../../testing/harness.ts';
import {
  auditOf,
  base32Decode,
  bootstrappedAdmin,
  challengeOf,
  countRows,
  enrolPasskey,
  enrolTotp,
  mfaStateOf,
  openStep,
  registrationBody,
  totpCode,
} from '../../testing/mfa-fixture.workerd.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';

const fx = createFixture();

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

const FactorRow = z.object({ enrol_id_hash: z.string().nullable(), credential_id: z.string() });

describe('first enrolment', () => {
  it('stages TOTP, then activates with the passkey: session, codes, active MFA, one audit entry (L3-7.1-s29)', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const totp = await enrolTotp(fx, pendingToken);
    expect(totp.response.status).toBe(200);
    expect(await json(totp.response)).toEqual({ stage: 'enroll', remaining: ['passkey'] });
    expect(tokenFrom(totp.response)).toBeNull();

    const authenticator = await createSoftAuthenticator();
    const completed = await enrolPasskey(fx, pendingToken, authenticator);
    expect(completed.status).toBe(200);
    expect(completed.headers.get('cache-control')).toBe('no-store');
    const body = await json(completed);
    expect(body['stage']).toBe('complete');
    expect(body['user']).toMatchObject({
      personId: account.personId,
      activeRole: 'admin',
      mustChangePassword: true,
    });
    const codes = body['recoveryCodes'] as string[];
    expect(codes).toHaveLength(10);
    for (const code of codes)
      expect(code).toMatch(
        /^[0-9A-HJKMNP-TV-Z]{5}(-[0-9A-HJKMNP-TV-Z]{5}){3}-[0-9A-HJKMNP-TV-Z]{6}$/,
      );
    expect(new Set(codes).size).toBe(10);

    // The cookie swap: the session is set, the step cleared, as two headers.
    const cookies = completed.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(
      cookies.some(
        (cookie) => cookie.startsWith('__Host-session=') && !cookie.includes('Max-Age=0'),
      ),
    ).toBe(true);
    expect(
      cookies.some((cookie) => cookie.startsWith('__Host-mfa=;') && cookie.includes('Max-Age=0')),
    ).toBe(true);

    const token = tokenFrom(completed);
    const session = await sessionOfToken(fx.db, token ?? '');
    expect(session?.mfa_at).not.toBeNull();
    expect(session?.reauth_at).toBe(session?.mfa_at);
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);

    expect(await mfaStateOf(fx.db, account.personId)).toMatchObject({ phase: 'active' });
    expect(await countRows(fx.db, 'mfa_pending', account.personId)).toBe(0);
    expect(await countRows(fx.db, 'mfa_totp', account.personId)).toBe(1);
    expect(await countRows(fx.db, 'mfa_passkeys', account.personId)).toBe(1);
    expect(await countRows(fx.db, 'mfa_codes', account.personId)).toBe(10);
    const factors = await fx.db.all(
      sql`SELECT enrol_id_hash, credential_id FROM mfa_passkeys WHERE person_id = ${account.personId}`,
      FactorRow,
    );
    expect(factors.every((row) => row.enrol_id_hash === null)).toBe(true);
    expect((await auditOf(fx.db, account.personId)).map((row) => row.action)).toEqual([
      'mfa.enrolled',
    ]);
  });
});

describe('enrolment, every path', () => {
  it('activates on the TOTP confirm when the passkey came first', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const first = await enrolPasskey(fx, pendingToken, await createSoftAuthenticator(-257));
    expect(await json(first)).toEqual({ stage: 'enroll', remaining: ['totp'] });
    const totp = await enrolTotp(fx, pendingToken);
    const body = await json(totp.response);
    expect(body['stage']).toBe('complete');
    expect(tokenFrom(totp.response)).not.toBeNull();
    expect(await mfaStateOf(fx.db, account.personId)).toMatchObject({ phase: 'active' });
  });

  it('activates exactly once when both completions run in parallel (R2)', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const started = await send(fx.app, '/api/auth/mfa/enroll/totp', {
      method: 'POST',
      pendingToken,
    });
    const secret = base32Decode(String((await json(started))['secret']));
    const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const challenge = challengeOf((await json(options)) as { challenge: string });
    const [confirm, register] = await Promise.all([
      send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
        body: { code: await hotp(secret, totpStep(Date.now())) },
        pendingToken,
      }),
      send(fx.app, '/api/auth/mfa/enroll/passkey', {
        body: await registrationBody(await createSoftAuthenticator(), challenge),
        pendingToken,
      }),
    ]);
    const stages = [
      String((await json(confirm))['stage']),
      String((await json(register))['stage']),
    ];
    expect(stages.sort()).toEqual(['complete', 'enroll']);
    expect(await countRows(fx.db, 'sessions', account.personId)).toBe(1);
    expect((await auditOf(fx.db, account.personId)).map((row) => row.action)).toEqual([
      'mfa.enrolled',
    ]);
    expect(await countRows(fx.db, 'mfa_codes', account.personId)).toBe(10);
  });

  it('keeps only the finishing step’s factors: a factor staged through another step is purged (§5)', async () => {
    const account = await bootstrappedAdmin(fx);
    const planted = await createSoftAuthenticator();
    const intruder = await openStep(fx, account);
    expect(await json(await enrolPasskey(fx, intruder, planted))).toEqual({
      stage: 'enroll',
      remaining: ['totp'],
    });
    const real = await createSoftAuthenticator();
    const owner = await openStep(fx, account);
    await enrolTotp(fx, owner);
    const completed = await enrolPasskey(fx, owner, real);
    expect((await json(completed))['stage']).toBe('complete');
    const rows = await fx.db.all(
      sql`SELECT enrol_id_hash, credential_id FROM mfa_passkeys WHERE person_id = ${account.personId}`,
      FactorRow,
    );
    expect(rows).toEqual([{ enrol_id_hash: null, credential_id: toBase64Url(real.credentialId) }]);
    expect(await countRows(fx.db, 'mfa_totp', account.personId)).toBe(1);
    expect(await countRows(fx.db, 'mfa_pending', account.personId)).toBe(0);
    // The intruder's step died with it.
    const after = await send(fx.app, '/api/auth/mfa/enroll/totp', {
      method: 'POST',
      pendingToken: intruder,
    });
    expect(after.status).toBe(401);
  });

  it('refuses every enrol route while MFA is active (rule R3-ii)', async () => {
    const account = await fx.account({ roles: ['admin'] });
    await seedMfaState(fx.db, account.personId, 'active');
    const pendingToken = await seedPending(fx.db, {
      personId: account.personId,
      purpose: 'enroll',
    });
    for (const path of ['/api/auth/mfa/enroll/totp', '/api/auth/mfa/enroll/passkey/options']) {
      const response = await send(fx.app, path, { method: 'POST', pendingToken });
      expect(response.status, path).toBe(403);
    }
    const confirm = await send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
      body: { code: '000000' },
      pendingToken,
    });
    expect(confirm.status).toBe(403);
    expect(await countRows(fx.db, 'mfa_totp', account.personId)).toBe(0);
  });

  it('shows the secret once, with an otpauth URI that names no person', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const response = await send(fx.app, '/api/auth/mfa/enroll/totp', {
      method: 'POST',
      pendingToken,
    });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const body = await json(response);
    expect(String(body['secret'])).toMatch(/^[A-Z2-7]{32}$/);
    const uri = new URL(String(body['uri']));
    expect(uri.protocol).toBe('otpauth:');
    expect(uri.searchParams.get('secret')).toBe(body['secret']);
    expect(uri.searchParams.get('algorithm')).toBe('SHA1');
    expect(uri.searchParams.get('digits')).toBe('6');
    expect(uri.searchParams.get('period')).toBe('30');
    expect(String(body['uri'])).not.toContain(account.loginCode);
    expect(String(body['uri'])).not.toContain(account.personId);
    // Starting again replaces the staged secret: one staged row, and the old secret no longer confirms.
    await send(fx.app, '/api/auth/mfa/enroll/totp', { method: 'POST', pendingToken });
    expect(await countRows(fx.db, 'mfa_totp', account.personId)).toBe(1);
    const stale = await send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
      body: { code: await totpCode(base32Decode(String(body['secret']))) },
      pendingToken,
    });
    expect(stale.status).toBe(401);
  });

  it('refuses a wrong confirm code and a confirm with nothing staged, keeping the step', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const nothing = await send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
      body: { code: '000000' },
      pendingToken,
    });
    expect(nothing.status).toBe(401);
    expect(await json(nothing)).toMatchObject({ code: 'invalid_credentials' });
    await send(fx.app, '/api/auth/mfa/enroll/totp', { method: 'POST', pendingToken });
    const wrong = await send(fx.app, '/api/auth/mfa/enroll/totp/confirm', {
      body: { code: '12345' },
      pendingToken,
    });
    expect(wrong.status).toBe(401);
    expect(wrong.headers.get('set-cookie')).toBeNull();
    expect(await countRows(fx.db, 'mfa_pending', account.personId)).toBe(1);
  });

  it('offers creation options as designed: UV required, ES256 and RS256, attestation none (L3-7.1-s1)', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const response = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const body = await json(response);
    expect(body).toMatchObject({
      rp: { id: 'app.test', name: 'دار الوقار' },
      user: { id: toBase64Url(fromHex(account.personId)), name: 'admin', displayName: 'admin' },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
      ],
      excludeCredentials: [],
      authenticatorSelection: { residentKey: 'discouraged', userVerification: 'required' },
      attestation: 'none',
      timeout: 300_000,
    });
  });

  it.each([
    ['a wrong origin', { origin: 'https://other.test' }],
    ['no user verification', { flags: 0x41 }],
    ['a webauthn.get type', { clientData: { type: 'webauthn.get' } }],
    ['a credential ID that differs from rawId', { credentialId: new Uint8Array(16) }],
  ])('refuses a registration with %s', async (_label, overrides) => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const challenge = challengeOf((await json(options)) as { challenge: string });
    const response = await send(fx.app, '/api/auth/mfa/enroll/passkey', {
      body: await registrationBody(await createSoftAuthenticator(), challenge, overrides),
      pendingToken,
    });
    expect(response.status).toBe(401);
    expect(await countRows(fx.db, 'mfa_passkeys', account.personId)).toBe(0);
  });

  it('refuses a body that is not an attestation response, before any work (L3-7.1-s3)', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const challenge = challengeOf((await json(options)) as { challenge: string });
    const request = await registrationBody(await createSoftAuthenticator(), challenge);
    const { attestationObject: _dropped, ...withoutAttestation } = request.credential.response;
    for (const credential of [
      { ...request.credential, response: withoutAttestation },
      { ...request.credential, type: 'password' },
      { ...request.credential, extra: 'x' },
    ]) {
      const response = await send(fx.app, '/api/auth/mfa/enroll/passkey', {
        body: { credential },
        pendingToken,
      });
      expect(response.status).toBe(400);
    }
    const accepted = await send(fx.app, '/api/auth/mfa/enroll/passkey', {
      body: request,
      pendingToken,
    });
    expect(accepted.status).toBe(200);
  });

  it('keeps the step alive when one TOTP confirm is sent twice in parallel', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const started = await send(fx.app, '/api/auth/mfa/enroll/totp', {
      method: 'POST',
      pendingToken,
    });
    const code = await totpCode(base32Decode(String((await json(started))['secret'])));
    const confirm = () =>
      send(fx.app, '/api/auth/mfa/enroll/totp/confirm', { body: { code }, pendingToken });
    const responses = await Promise.all([confirm(), confirm(), confirm()]);
    for (const response of responses) {
      expect(response.status).toBe(200);
      expect(await json(response)).toEqual({ stage: 'enroll', remaining: ['passkey'] });
      expect(response.headers.get('set-cookie')).toBeNull();
    }
    const completed = await enrolPasskey(fx, pendingToken, await createSoftAuthenticator());
    expect((await json(completed))['stage']).toBe('complete');
  });

  it('accepts the standard browser serialisation and ignores its extra members (L3-7.1-s3)', async () => {
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    await enrolTotp(fx, pendingToken);
    const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const challenge = challengeOf((await json(options)) as { challenge: string });
    const request = await registrationBody(await createSoftAuthenticator(), challenge);
    const response = await send(fx.app, '/api/auth/mfa/enroll/passkey', {
      body: {
        credential: {
          ...request.credential,
          authenticatorAttachment: 'platform',
          clientExtensionResults: {},
          response: {
            ...request.credential.response,
            authenticatorData: 'AAAA',
            publicKey: 'AAAA',
            publicKeyAlgorithm: -8,
          },
        },
      },
      pendingToken,
    });
    expect(response.status).toBe(200);
    // The ignored members change nothing: the stored algorithm comes from the attestation.
    const Alg = z.object({ alg: z.number() });
    expect(
      await fx.db.first(
        sql`SELECT alg FROM mfa_passkeys WHERE person_id = ${account.personId}`,
        Alg,
      ),
    ).toEqual({ alg: -7 });
  });

  it('refuses a reused challenge and a credential already registered to anyone (L3-7.1-s8, L3-7.1-s26)', async () => {
    const owner = await bootstrappedAdmin(fx);
    const authenticator = await createSoftAuthenticator();
    expect((await enrolPasskey(fx, await openStep(fx, owner), authenticator)).status).toBe(200);

    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const taken = await enrolPasskey(fx, pendingToken, authenticator);
    expect(taken.status).toBe(401);
    const options = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      method: 'POST',
      pendingToken,
    });
    const challenge = challengeOf((await json(options)) as { challenge: string });
    const fresh = await createSoftAuthenticator();
    expect(
      (
        await send(fx.app, '/api/auth/mfa/enroll/passkey', {
          body: await registrationBody(fresh, challenge),
          pendingToken,
        })
      ).status,
    ).toBe(200);
    const replay = await send(fx.app, '/api/auth/mfa/enroll/passkey', {
      body: await registrationBody(await createSoftAuthenticator(), challenge),
      pendingToken,
    });
    expect(replay.status).toBe(401);
  });

  it('enrols from the recovering phase too, after a recovery', async () => {
    const account = await fx.account({ roles: ['admin'] });
    await seedMfaState(fx.db, account.personId, 'recovering');
    const pendingToken = await seedPending(fx.db, {
      personId: account.personId,
      purpose: 'enroll',
      expiresAt: Date.now() + 900_000,
    });
    await enrolTotp(fx, pendingToken);
    const completed = await enrolPasskey(fx, pendingToken, await createSoftAuthenticator());
    expect((await json(completed))['stage']).toBe('complete');
    const session = await sessionOfToken(fx.db, tokenFrom(completed) ?? '');
    expect(session?.person_id).toBe(account.personId);
    expect(await mfaStateOf(fx.db, account.personId)).toMatchObject({ phase: 'active' });
  });

  it('ends the step when the temporary password runs out, and activates nothing (T1.3a)', async () => {
    const account = await fx.account({ roles: ['admin'] });
    await seedMfaState(fx.db, account.personId, 'recovering');
    const pendingToken = await seedPending(fx.db, {
      personId: account.personId,
      purpose: 'enroll',
      expiresAt: Date.now() + 900_000,
    });
    await enrolTotp(fx, pendingToken);
    await fx.db.run(
      sql`UPDATE accounts SET must_change_password = 1, temporary_password_expires_at = ${Date.now() - 1}
          WHERE person_id = ${account.personId}`,
    );
    const refused = await send(fx.app, '/api/auth/mfa/enroll/passkey/options', {
      body: {},
      pendingToken,
    });
    expect(refused.status).toBe(401);
    expect(await mfaStateOf(fx.db, account.personId)).toMatchObject({ phase: 'recovering' });
  });

  it('stores the passkey record and logs no secret (L3-7.1-s27)', async () => {
    const before = fx.lines.length;
    const account = await bootstrappedAdmin(fx);
    const pendingToken = await openStep(fx, account);
    const totp = await enrolTotp(fx, pendingToken);
    const completed = await enrolPasskey(fx, pendingToken, await createSoftAuthenticator());
    const codes = (await json(completed))['recoveryCodes'] as string[];
    const logged = fx.lines.slice(before).join('\n');
    for (const code of codes) expect(logged).not.toContain(code);
    expect(logged).not.toContain(toBase32(totp.secret));
    const Record = z.object({
      alg: z.number(),
      sign_count: z.number(),
      transports: z.string().nullable(),
      backup_eligible: z.number(),
      backed_up: z.number(),
    });
    expect(
      await fx.db.first(
        sql`SELECT alg, sign_count, transports, backup_eligible, backed_up FROM mfa_passkeys
            WHERE person_id = ${account.personId}`,
        Record,
      ),
    ).toEqual({
      alg: -7,
      sign_count: 0,
      transports: '["internal"]',
      backup_eligible: 0,
      backed_up: 0,
    });
  });
});

// Measured and pinned at T0.5b P6 (design §6): a fixed number of statements per request, whatever
// the data. A change must be deliberate and justified in review.
describe('statement budgets (design §6)', () => {
  it('runs each enrolment route in a fixed number of statements', async () => {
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
    const account = await bootstrappedAdmin(recorded);
    const pendingToken = await openStep(recorded, account);
    let secret = '';
    const totp = await count(async () => {
      const response = await send(recorded.app, '/api/auth/mfa/enroll/totp', {
        method: 'POST',
        pendingToken,
      });
      secret = String((await json(response.clone()))['secret']);
      return response;
    }, 200);
    const confirm = await count(
      async () =>
        send(recorded.app, '/api/auth/mfa/enroll/totp/confirm', {
          body: { code: await totpCode(base32Decode(secret)) },
          pendingToken,
        }),
      200,
    );
    let challenge = '';
    const options = await count(async () => {
      const response = await send(recorded.app, '/api/auth/mfa/enroll/passkey/options', {
        method: 'POST',
        pendingToken,
      });
      challenge = String((await json(response.clone()))['challenge']);
      return response;
    }, 200);
    const body = await registrationBody(
      await createSoftAuthenticator(),
      challengeOf({ challenge }),
    );
    const passkey = await count(
      () => send(recorded.app, '/api/auth/mfa/enroll/passkey', { body, pendingToken }),
      200,
    );
    expect({ totp, confirm, options, passkey }).toEqual({
      totp: { reads: 3, writes: 2 },
      // Each confirm carries the whole guarded activation batch (it is a no-op until the second
      // factor exists), including the ten recovery codes as ten inserts: one round trip.
      confirm: { reads: 7, writes: 22 },
      options: { reads: 4, writes: 1 },
      passkey: { reads: 7, writes: 24 },
    });
  });
});
