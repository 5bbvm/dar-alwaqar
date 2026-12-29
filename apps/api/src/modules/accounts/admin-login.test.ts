// Admin sign-in through the second-factor step (T0.5b, design §1.2, R1, R4, R5 S1), end to end in
// workerd: a correct admin password opens a pending step (202 and `__Host-mfa`), never a session;
// the step's stage follows the MFA state; logout and a password change end pending steps; every
// session rotation carries `mfa_at`. Synthetic data only.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../platform/crypto/digest.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionOfToken,
  sessionsOf,
} from '../../testing/accounts-fixture.workerd.ts';
import {
  pendingTokenFrom,
  recordingDatabase,
  seedMfaState,
  seedPending,
  seedSession,
  send,
  tokenFrom,
} from '../../testing/harness.ts';
import { enrolledAdmin } from '../../testing/mfa-fixture.workerd.ts';
import { createRoleUse } from '../enrollment/index.ts';
import { createSecondFactorGate } from '../mfa/index.ts';
import { DEFAULT_ROLE_ORDER } from './model.ts';

const fx = createFixture();

/** A gate whose MFA state is moved on by a reset right after it was read: the login races it. */
const racing = createFixture({
  maxHashesInFlight: 16,
  roleUse: createRoleUse,
  secondFactor: (deps) => {
    const real = createSecondFactorGate(deps);
    return {
      ...real,
      async begin(input) {
        const start = await real.begin(input);
        await deps.db.run(
          sql`UPDATE mfa_state SET phase = 'recovering' WHERE person_id = ${input.personId}`,
        );
        return start;
      },
    };
  },
});
const MINUTE = 60_000;

const PendingRow = z.object({
  id_hash: z.string(),
  purpose: z.string(),
  created_at: z.number(),
  expires_at: z.number(),
});
const pendingOf = (personId: string) =>
  fx.db.all(
    sql`SELECT id_hash, purpose, created_at, expires_at FROM mfa_pending
        WHERE person_id = ${personId} ORDER BY created_at, id_hash`,
    PendingRow,
  );

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

/** Seeds confirmed factors and unused recovery codes for a person. */
async function seedFactors(
  personId: string,
  factors: { totp?: boolean; passkey?: boolean; codes?: number },
): Promise<void> {
  const now = Date.now();
  const statements = [];
  if (factors.totp === true) {
    statements.push(sql`INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
        VALUES (${randomId()}, ${personId}, 'k1', 'iv', 'ciphertext', 0, ${now}, ${now})`);
  }
  if (factors.passkey === true) {
    statements.push(sql`INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, backup_eligible, backed_up, created_at)
        VALUES (${randomId()}, ${personId}, ${`credential-${randomId()}`}, 'key', -7, 0, 0, 0, ${now})`);
  }
  for (let index = 0; index < (factors.codes ?? 0); index += 1) {
    statements.push(sql`INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at)
        VALUES (${randomId()}, ${personId}, 'recovery', ${await sha256Hex(randomId())}, 'r1', ${now})`);
  }
  if (statements.length > 0) await fx.db.commit(statements);
}

async function admin(
  phase: 'active' | 'recovering' | 'awaiting_first_enrolment' | null,
  options: { mustChangePassword?: boolean; roles?: readonly ('admin' | 'teacher')[] } = {},
) {
  const account = await fx.account({
    roles: options.roles ?? ['admin'],
    ...(options.mustChangePassword === true ? { mustChangePassword: true } : {}),
  });
  if (phase !== null) await seedMfaState(fx.db, account.personId, phase);
  return account;
}

describe('an admin password opens a second-factor step, never a session', () => {
  it('answers 202 verify with the factors that exist, a Strict pending cookie and no session', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true, passkey: true, codes: 2 });
    fx.spy.calls.verify = 0;
    const before = Date.now();
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(response.status).toBe(202);
    expect(await json(response)).toEqual({ stage: 'verify', factors: ['totp', 'passkey', 'code'] });
    expect(response.headers.get('cache-control')).toBe('no-store');
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(1);
    expect(cookies[0]).toMatch(
      /^__Host-mfa=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=600$/,
    );
    expect(tokenFrom(response)).toBeNull();
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
    const token = pendingTokenFrom(response) ?? '';
    const rows = await pendingOf(account.personId);
    expect(rows).toHaveLength(1);
    // Only the token's hash is stored, and the step lives ten minutes from the login.
    expect(rows[0]?.id_hash).toBe(await sha256Hex(token));
    expect(rows[0]?.purpose).toBe('verify');
    expect((rows[0]?.expires_at ?? 0) - (rows[0]?.created_at ?? 0)).toBe(10 * MINUTE);
    expect(rows[0]?.created_at).toBeGreaterThanOrEqual(before);
    expect(fx.spy.calls.verify).toBe(1);
    expect(fx.events()).toContainEqual(
      expect.objectContaining({
        event: 'auth.mfa_pending',
        personId: account.personId,
        stage: 'verify',
      }),
    );
  });

  it('lists only the factors that exist, and no code once the codes are used up', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(await json(response)).toEqual({ stage: 'verify', factors: ['totp'] });
  });

  it('opens a code-only verify step while recovering (after a recovery or a peer reset)', async () => {
    const account = await admin('recovering');
    await seedFactors(account.personId, { codes: 1 });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(response.status).toBe(202);
    expect(await json(response)).toEqual({ stage: 'verify', factors: ['code'] });
  });

  it('opens a 15-minute enroll step only for a maintenance grant with the password change owed', async () => {
    const account = await admin('awaiting_first_enrolment', { mustChangePassword: true });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(response.status).toBe(202);
    expect(await json(response)).toEqual({ stage: 'enroll', factors: ['totp', 'passkey'] });
    expect(response.headers.getSetCookie()[0]).toContain('Max-Age=900');
    expect((await pendingOf(account.personId)).map((row) => row.purpose)).toEqual(['enroll']);
  });

  it('opens the step whatever the other roles: an admin who is also a teacher', async () => {
    const account = await admin('active', { roles: ['admin', 'teacher'] });
    await seedFactors(account.personId, { passkey: true });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(response.status).toBe(202);
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
  });

  it.each([
    ['no MFA state at all', null, false],
    [
      'a first-enrolment grant without the forced password change',
      'awaiting_first_enrolment',
      false,
    ],
  ] as const)(
    'refuses %s with 403 mfa_grant_required, never enroll',
    async (_label, phase, must) => {
      const account = await admin(phase, { mustChangePassword: must });
      await fx.login(account.loginCode, 'a wrong password for the throttle');
      const response = await fx.login(account.loginCode, PASSWORD);
      expect(response.status).toBe(403);
      expect(await json(response)).toMatchObject({ code: 'mfa_grant_required' });
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(await pendingOf(account.personId)).toEqual([]);
      expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
      // The password was right, so the throttle was reset.
      expect((await fx.throttleRow(account.loginCode))?.consecutive_failures).toBe(0);
      expect(fx.events()).toContainEqual(
        expect.objectContaining({ event: 'auth.mfa_grant_missing', personId: account.personId }),
      );
    },
  );

  it('clears a presented session and step when it refuses, and ends both', async () => {
    const account = await admin(null);
    const session = await seedSession(fx.db, {
      personId: account.personId,
      role: 'admin',
    });
    const pending = await seedPending(fx.db, { personId: account.personId, purpose: 'verify' });
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      token: session,
      pendingToken: pending,
    });
    expect(response.status).toBe(403);
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
      '__Host-mfa=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
    ]);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await sessionOfToken(fx.db, session)).toBeNull();
    expect(await pendingOf(account.personId)).toEqual([]);
  });

  it('opens nothing and answers 503 when a reset races the login, keeping the live steps', async () => {
    const account = await racing.account({ roles: ['admin'] });
    await seedMfaState(racing.db, account.personId, 'active');
    await seedFactors(account.personId, { totp: true });
    const now = Date.now();
    for (const age of [3, 2, 1]) {
      await seedPending(racing.db, {
        personId: account.personId,
        purpose: 'verify',
        createdAt: now - age * MINUTE,
      });
    }
    const before = (await pendingOf(account.personId)).map((row) => row.id_hash);
    const session = await seedSession(racing.db, { personId: account.personId, role: 'admin' });
    const response = await send(racing.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      token: session,
    });
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(await json(response)).toMatchObject({ code: 'service_busy' });
    expect(pendingTokenFrom(response)).toBeNull();
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    ]);
    expect((await pendingOf(account.personId)).map((row) => row.id_hash)).toEqual(before);
    expect(await sessionOfToken(racing.db, session)).toBeNull();
  });

  it('opens no step when the password changes during the login (D-114)', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    fx.spy.calls.verify = 0;
    let open: () => void = () => {};
    fx.spy.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    try {
      const pending = fx.login(account.loginCode, PASSWORD);
      for (let waited = 0; fx.spy.calls.verify < 1 && waited < 200; waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(fx.spy.calls.verify).toBe(1);
      await fx.db.run(
        sql`UPDATE accounts SET password_hash = 'another hash' WHERE person_id = ${account.personId}`,
      );
      open();
      const response = await pending;
      expect(response.status).toBe(503);
      expect(await json(response)).toMatchObject({ code: 'service_busy' });
      expect(pendingTokenFrom(response)).toBeNull();
      expect(await pendingOf(account.personId)).toEqual([]);
    } finally {
      open();
      fx.spy.gate = null;
    }
  });

  it('never answers admin_login_unavailable any more', async () => {
    const account = await admin(null);
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(await json(response)).not.toMatchObject({ code: 'admin_login_unavailable' });
  });

  it('gives a wrong admin password the ordinary 401, and opens nothing', async () => {
    const account = await admin('active');
    const response = await fx.login(account.loginCode, 'not the password at all');
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ code: 'invalid_credentials' });
    expect(await pendingOf(account.personId)).toEqual([]);
  });
});

describe('cookies and rows a new step replaces', () => {
  it('ends a presented session and clears its cookie, alongside the new pending cookie', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    const old = await seedSession(fx.db, { personId: account.personId, role: 'admin' });
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      token: old,
    });
    expect(response.status).toBe(202);
    const cookies = response.headers.getSetCookie();
    expect(cookies).toHaveLength(2);
    expect(cookies[0]).toMatch(/^__Host-mfa=[A-Za-z0-9_-]{43};/);
    expect(cookies[1]).toBe('__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
    expect(await sessionOfToken(fx.db, old)).toBeNull();
  });

  it('ends a presented pending step', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    const old = await seedPending(fx.db, { personId: account.personId, purpose: 'verify' });
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      pendingToken: old,
    });
    const fresh = pendingTokenFrom(response) ?? '';
    expect((await pendingOf(account.personId)).map((row) => row.id_hash)).toEqual([
      await sha256Hex(fresh),
    ]);
  });

  it("ends an admin's step left in the browser when a non-admin signs in, and clears its cookie", async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    const left = await seedPending(fx.db, { personId: account.personId, purpose: 'verify' });
    const teacher = await fx.account({ roles: ['teacher'] });
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: teacher.loginCode, password: PASSWORD },
      pendingToken: left,
    });
    expect(response.status).toBe(200);
    const cookies = response.headers.getSetCookie();
    expect(cookies[0]).toMatch(/^__Host-session=[A-Za-z0-9_-]{43};/);
    expect(cookies[1]).toBe('__Host-mfa=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0');
    expect(await pendingOf(account.personId)).toEqual([]);
  });

  it('keeps at most three live steps per person: a fourth deletes the oldest', async () => {
    const account = await admin('active');
    await seedFactors(account.personId, { totp: true });
    const now = Date.now();
    const seeded = [];
    for (const age of [3, 2, 1]) {
      seeded.push(
        await seedPending(fx.db, {
          personId: account.personId,
          purpose: 'verify',
          createdAt: now - age * MINUTE,
        }),
      );
    }
    const response = await fx.login(account.loginCode, PASSWORD);
    const kept = (await pendingOf(account.personId)).map((row) => row.id_hash);
    expect(kept).toHaveLength(3);
    expect(kept).not.toContain(await sha256Hex(seeded[0] ?? ''));
    expect(kept).toContain(await sha256Hex(seeded[1] ?? ''));
    expect(kept).toContain(await sha256Hex(seeded[2] ?? ''));
    expect(kept).toContain(await sha256Hex(pendingTokenFrom(response) ?? ''));
  });

  it("deletes expired steps as housekeeping, and leaves another person's live step alone", async () => {
    const [account, other] = [await admin('active'), await admin('active')];
    await seedFactors(account.personId, { totp: true });
    const expired = await seedPending(fx.db, {
      personId: other.personId,
      purpose: 'verify',
      createdAt: Date.now() - 20 * MINUTE,
      expiresAt: Date.now() - 10 * MINUTE,
    });
    const live = await seedPending(fx.db, { personId: other.personId, purpose: 'verify' });
    await fx.login(account.loginCode, PASSWORD);
    const kept = (await pendingOf(other.personId)).map((row) => row.id_hash);
    expect(kept).toEqual([await sha256Hex(live)]);
    expect(kept).not.toContain(await sha256Hex(expired));
  });
});

describe('logout and password change end pending steps', () => {
  it('logout ends the presented step and clears both cookies', async () => {
    const account = await admin('active');
    const pending = await seedPending(fx.db, { personId: account.personId, purpose: 'verify' });
    const response = await send(fx.app, '/api/auth/logout', {
      method: 'POST',
      pendingToken: pending,
    });
    expect(response.status).toBe(204);
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
      '__Host-mfa=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0',
    ]);
    expect(await pendingOf(account.personId)).toEqual([]);
  });

  it('logout without a pending cookie clears only the session cookie', async () => {
    const response = await send(fx.app, '/api/auth/logout', { method: 'POST' });
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    ]);
  });

  it("a password change ends every pending step of the person, and nobody else's", async () => {
    const [account, other] = [await admin('active'), await admin('active')];
    for (const purpose of ['verify', 'enroll'] as const) {
      await seedPending(fx.db, { personId: account.personId, purpose });
    }
    const untouched = await seedPending(fx.db, { personId: other.personId, purpose: 'verify' });
    const token = await seedSession(fx.db, { personId: account.personId, role: 'admin' });
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: 'a calm evening by the sea' },
      token,
    });
    expect(response.status).toBe(200);
    expect(await pendingOf(account.personId)).toEqual([]);
    expect((await pendingOf(other.personId)).map((row) => row.id_hash)).toEqual([
      await sha256Hex(untouched),
    ]);
  });
});

describe('every rotation carries the second factor (design §1.9)', () => {
  const rotations = [
    ['a re-authentication', '/api/auth/reauth', { password: PASSWORD }],
    ['a role switch', '/api/auth/role', { role: 'teacher' }],
    ['a password change', '/api/auth/password', { newPassword: 'a quiet walk at dawn' }],
  ] as const;

  it.each(rotations)('%s copies mfa_at to the new session', async (_label, path, body) => {
    const account = await admin('active', { roles: ['admin', 'teacher'] });
    const mfaAt = Date.now() - 2 * MINUTE;
    const token = await seedSession(fx.db, { personId: account.personId, role: 'admin', mfaAt });
    const response = await send(fx.app, path, { body, token });
    expect(response.status).toBe(200);
    const rotated = tokenFrom(response) ?? '';
    expect((await sessionOfToken(fx.db, rotated))?.mfa_at).toBe(mfaAt);
    expect((await send(fx.app, '/api/auth/me', { token: rotated })).status).toBe(200);
  });

  it("keeps an admin password change within the second factor's 7 days, row and cookie alike", async () => {
    const account = await admin('active');
    const mfaAt = Date.now() - 2 * 24 * 60 * MINUTE;
    const token = await seedSession(fx.db, { personId: account.personId, role: 'admin', mfaAt });
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: 'a long road through the hills' },
      token,
    });
    expect(response.status).toBe(200);
    const row = await sessionOfToken(fx.db, tokenFrom(response) ?? '');
    expect(row?.absolute_expires_at).toBe(mfaAt + 7 * 24 * 60 * MINUTE);
    const maxAge = Number(/Max-Age=(\d+)/.exec(response.headers.get('set-cookie') ?? '')?.[1]);
    expect(maxAge).toBeLessThanOrEqual(5 * 24 * 3600);
    expect(maxAge).toBeGreaterThan(5 * 24 * 3600 - 60);
  });

  it('gives a non-admin login no mfa_at', async () => {
    const account = await fx.account({ roles: ['teacher'] });
    const token = await fx.signIn(account);
    expect((await sessionOfToken(fx.db, token))?.mfa_at).toBeNull();
  });

  it('puts admin first in the default role order', () => {
    expect(DEFAULT_ROLE_ORDER).toEqual(['admin', 'teacher', 'parent', 'student']);
  });
});

// Measured and pinned at T0.5b P6 (design §6): a fixed number of statements per request, whatever
// the data. A change must be deliberate and justified in review.
describe('statement budgets of the routes T0.5b changed (design §6)', () => {
  it('signs an admin in to a step, ends a step at logout, and changes an admin password', async () => {
    const recorder = recordingDatabase(fx.db);
    const recorded = createFixture(undefined, [], { appDb: recorder.db });
    const count = async (request: () => Promise<Response>, status: number) => {
      recorder.reads.length = 0;
      recorder.writes.length = 0;
      expect((await request()).status).toBe(status);
      return { reads: recorder.reads.length, writes: recorder.writes.length };
    };
    const admin = (await enrolledAdmin(fx)).account;
    let pendingToken = '';
    const login = await count(async () => {
      const response = await recorded.login(admin.loginCode, PASSWORD);
      pendingToken = pendingTokenFrom(response) ?? '';
      return response;
    }, 202);
    const logout = await count(
      () => send(recorded.app, '/api/auth/logout', { method: 'POST', pendingToken }),
      204,
    );
    const token = await seedSession(fx.db, { personId: admin.personId, role: 'admin' });
    const password = await count(
      () =>
        send(recorded.app, '/api/auth/password', {
          body: { newPassword: 'bright lantern garden' },
          token,
        }),
      200,
    );
    expect({ login, logout, password }).toEqual({
      login: { reads: 2, writes: 7 },
      logout: { reads: 0, writes: 1 },
      password: { reads: 6, writes: 5 },
    });
  });
});
