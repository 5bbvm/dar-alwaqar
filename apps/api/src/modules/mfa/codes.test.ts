// Recovery and enrolment codes through the real routes (T0.5b, design §1.4, R1, R5 S3–S4), in workerd:
// a code turns a verify step into an enrolment step and ends every factor and session; recovery codes
// stay valid until the next activation; an enrolment code works only while recovering and unexpired;
// parallel uses of one code have one effect; the plaintext is never stored. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { mac, parseKeyring } from '../../platform/crypto/keyring.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import { createFixture, PASSWORD } from '../../testing/accounts-fixture.workerd.ts';
import { pendingTokenFrom, send } from '../../testing/harness.ts';
import {
  auditOf,
  clearMfaDelay,
  countRows,
  enrolledAdmin,
  enrolPasskey,
  enrolTotp,
  mfaStateOf,
  openStep,
} from '../../testing/mfa-fixture.workerd.ts';
import { createSoftAuthenticator } from '../../testing/webauthn-authenticator.ts';

const fx = createFixture();

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

const useCode = (pendingToken: string, code: string) =>
  send(fx.app, '/api/auth/mfa/code', { body: { code }, pendingToken });

const CodeRow = z.object({
  kind: z.string(),
  used_at: z.number().nullable(),
  code_hmac: z.string(),
});
const codesOf = (personId: string) =>
  fx.db.all(
    sql`SELECT kind, used_at, code_hmac FROM mfa_codes WHERE person_id = ${personId} ORDER BY id`,
    CodeRow,
  );

/** Plants a peer-reset enrolment code (P4 issues these; the format and HMAC are the module's). */
async function plantEnrolmentCode(personId: string, expiresAt: number): Promise<string> {
  const code = 'ABCDEFGHJKMNPQRSTVWXYZ0123';
  const ring = parseKeyring(fx.config.mfaRecoveryKeys, 'hmac');
  await fx.db.run(
    sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at)
        VALUES (${randomId()}, ${personId}, 'enrolment',
                ${await mac(ring, `mfa.enrolment.v1|${personId}|${code}`)}, ${ring.current.id},
                ${Date.now()}, ${expiresAt})`,
  );
  return code;
}

describe('a recovery code', () => {
  it('opens an enrolment step and ends every factor and session (design R1)', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    // Typed loosely: lower case, without hyphens.
    const typed = (admin.recoveryCodes[0] ?? '').replaceAll('-', '').toLowerCase();
    const response = await useCode(pendingToken, typed);
    expect(response.status).toBe(202);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await json(response)).toEqual({ stage: 'enroll', factors: ['totp', 'passkey'] });
    const step = pendingTokenFrom(response);
    expect(step).not.toBeNull();
    expect(step).not.toBe(pendingToken);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=900');

    expect((await send(fx.app, '/api/auth/me', { token: admin.token })).status).toBe(401);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    expect(await countRows(fx.db, 'mfa_totp', personId)).toBe(0);
    expect(await countRows(fx.db, 'mfa_passkeys', personId)).toBe(0);
    expect(await countRows(fx.db, 'mfa_pending', personId)).toBe(1);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ phase: 'recovering' });
    const codes = await codesOf(personId);
    expect(codes.filter((row) => row.used_at === null)).toHaveLength(9);
    const audit = (await auditOf(fx.db, personId)).filter(
      (row) => row.action === 'mfa.recovery_used',
    );
    expect(audit.map((row) => JSON.parse(row.details))).toEqual([
      { kind: 'recovery', remaining: 9 },
    ]);
    // The old step is gone; the new one enrols.
    expect(
      (await send(fx.app, '/api/auth/mfa/enroll/totp', { method: 'POST', pendingToken: step }))
        .status,
    ).toBe(200);
  });

  it('works once; the others stay valid until the next activation, which replaces them', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const [first, second] = admin.recoveryCodes;
    expect((await useCode(await openStep(fx, admin.account), first ?? '')).status).toBe(202);

    // The enrolment window lapsed: a password login in `recovering` asks for a code only.
    const login = await fx.login(admin.account.loginCode, PASSWORD);
    expect(await json(login)).toEqual({ stage: 'verify', factors: ['code'] });
    const verify = pendingTokenFrom(login) ?? '';
    expect((await useCode(verify, first ?? '')).status).toBe(401);
    const recovered = await useCode(verify, second ?? '');
    expect(recovered.status).toBe(202);

    // Re-enrolment activates again and issues ten fresh codes; the old ones are gone.
    const step = pendingTokenFrom(recovered) ?? '';
    expect((await enrolTotp(fx, step)).response.status).toBe(200);
    const completed = await enrolPasskey(fx, step, await createSoftAuthenticator());
    const body = await json(completed);
    expect(body['stage']).toBe('complete');
    const fresh = body['recoveryCodes'] as string[];
    expect(fresh.some((code) => admin.recoveryCodes.includes(code))).toBe(false);
    const rows = await codesOf(personId);
    expect(rows).toHaveLength(10);
    expect(rows.every((row) => row.used_at === null && row.kind === 'recovery')).toBe(true);
    expect(await mfaStateOf(fx.db, personId)).toMatchObject({ phase: 'active' });
    const third = admin.recoveryCodes[2] ?? '';
    expect((await useCode(await openStep(fx, admin.account), third)).status).toBe(401);
  });

  it('has one effect when used in parallel (R2)', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    const code = admin.recoveryCodes[0] ?? '';
    const responses = await Promise.all(
      Array.from({ length: 3 }, () => useCode(pendingToken, code)),
    );
    expect(responses.filter((response) => response.status === 202)).toHaveLength(1);
    expect(await countRows(fx.db, 'mfa_pending', personId)).toBe(1);
    expect((await codesOf(personId)).filter((row) => row.used_at !== null)).toHaveLength(1);
    const audit = (await auditOf(fx.db, personId)).filter(
      (row) => row.action === 'mfa.recovery_used',
    );
    expect(audit).toHaveLength(1);
  });

  it("refuses another person's code, and shares the throttle with TOTP", async () => {
    const admin = await enrolledAdmin(fx);
    const other = await enrolledAdmin(fx);
    const pendingToken = await openStep(fx, admin.account);
    const refused = await useCode(pendingToken, other.recoveryCodes[0] ?? '');
    expect(refused.status).toBe(401);
    expect(await json(refused)).toMatchObject({ code: 'invalid_credentials' });
    expect((await useCode(pendingToken, 'not a code')).status).toBe(401);
    expect(
      (await send(fx.app, '/api/auth/mfa/totp', { body: { code: '000000' }, pendingToken })).status,
    ).toBe(401);
    expect(await mfaStateOf(fx.db, admin.account.personId)).toMatchObject({
      consecutive_failures: 3,
    });
    expect((await useCode(pendingToken, admin.recoveryCodes[0] ?? '')).status).toBe(429);
    await clearMfaDelay(fx.db, admin.account.personId);
    expect((await useCode(pendingToken, admin.recoveryCodes[0] ?? '')).status).toBe(202);
  });

  it('ends an admin password change that was hashing when the recovery committed (D-096)', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    const pendingToken = await openStep(fx, admin.account);
    let recovery: Response | null = null;
    fx.spy.beforeHash = async () => {
      fx.spy.beforeHash = null;
      recovery = await useCode(pendingToken, admin.recoveryCodes[0] ?? '');
    };
    const change = await send(fx.app, '/api/auth/password', {
      body: { newPassword: 'bright lantern garden' },
      token: admin.token,
    });
    expect((recovery as Response | null)?.status).toBe(202);
    expect(change.status).toBe(401);
    expect(await countRows(fx.db, 'sessions', personId)).toBe(0);
    expect((await fx.login(admin.account.loginCode, PASSWORD)).status).toBe(202);
  });

  it('is never stored in plain text', async () => {
    const admin = await enrolledAdmin(fx);
    const rows = await codesOf(admin.account.personId);
    const stored = JSON.stringify(rows);
    for (const code of admin.recoveryCodes) {
      expect(stored).not.toContain(code);
      expect(stored).not.toContain(code.replaceAll('-', ''));
    }
    expect(rows.every((row) => /^[0-9a-f]{64}$/.test(row.code_hmac))).toBe(true);
  });
});

describe('an enrolment code (R1, R5 S3–S4)', () => {
  it('opens an enrolment step while recovering, and is used up', async () => {
    const admin = await enrolledAdmin(fx);
    const { personId } = admin.account;
    await fx.db.commit([
      sql`DELETE FROM mfa_totp WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_passkeys WHERE person_id = ${personId}`,
      sql`DELETE FROM mfa_codes WHERE person_id = ${personId}`,
      sql`UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${personId}`,
    ]);
    const code = await plantEnrolmentCode(personId, Date.now() + 72 * 3_600_000);
    const response = await useCode(await openStep(fx, admin.account), code.toLowerCase());
    expect(response.status).toBe(202);
    const audit = (await auditOf(fx.db, personId)).filter(
      (row) => row.action === 'mfa.recovery_used',
    );
    expect(audit.map((row) => JSON.parse(row.details))).toEqual([
      { kind: 'enrolment', remaining: 0 },
    ]);
    // Used up: the lapsed window needs a new peer reset (R5 S4).
    const login = await fx.login(admin.account.loginCode, PASSWORD);
    expect(login.status).toBe(403);
    expect(await json(login)).toMatchObject({ code: 'mfa_grant_required' });
  });

  it('is refused once expired, and while MFA is active', async () => {
    const expiredAdmin = await enrolledAdmin(fx);
    await fx.db.run(
      sql`UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${expiredAdmin.account.personId}`,
    );
    const expired = await plantEnrolmentCode(expiredAdmin.account.personId, Date.now() - 1);
    expect((await useCode(await openStep(fx, expiredAdmin.account), expired)).status).toBe(401);

    const activeAdmin = await enrolledAdmin(fx);
    const live = await plantEnrolmentCode(activeAdmin.account.personId, Date.now() + 3_600_000);
    expect((await useCode(await openStep(fx, activeAdmin.account), live)).status).toBe(401);
    expect(await mfaStateOf(fx.db, activeAdmin.account.personId)).toMatchObject({
      phase: 'active',
    });
  });
});
