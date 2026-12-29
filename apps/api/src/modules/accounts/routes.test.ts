// The authentication endpoints, end to end in workerd against a real D1 and the real Argon2 wasm.
import { beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { blocklistKey, sha256Hex } from '../../platform/crypto/digest.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionOfToken,
  sessionsOf,
} from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send, tokenFrom } from '../../testing/harness.ts';
import { SECRET_MARKER } from '../../testing/test-modules.ts';
import { realHasher } from '../../testing/wasm-hasher.workerd.ts';

const fx = createFixture();
const NEW_PASSWORD = 'bright lantern garden';
const WRONG = 'definitely not the password';
const DAY = 86_400_000;

beforeEach(() => {
  fx.spy.calls.hash = 0;
  fx.spy.calls.verify = 0;
  fx.spy.calls.derive = 0;
  fx.limiter.denied = false;
  fx.limiter.keys.length = 0;
});

async function json(response: Response): Promise<Record<string, unknown>> {
  return (await response.json()) as Record<string, unknown>;
}

/** A body with the per-request ID removed, so two refusals can be compared. */
async function sameShape(response: Response): Promise<unknown> {
  const { requestId: _omitted, ...rest } = await json(response);
  return { status: response.status, ...rest };
}

describe('POST /api/auth/login', () => {
  it('signs in: the user, and a __Host- cookie with exactly the required attributes', async () => {
    const account = await fx.account({ fullName: 'Synthetic Learner', gender: 'female' });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      personId: account.personId,
      fullName: 'Synthetic Learner',
      gender: 'female',
      activeRole: 'student',
      roles: ['student'],
      mustChangePassword: false,
    });
    const cookie = response.headers.get('set-cookie') ?? '';
    expect(cookie).toMatch(
      /^__Host-session=[A-Za-z0-9_-]{43}; Path=\/; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000$/,
    );
    expect(cookie).not.toMatch(/Domain/i);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('stores only the SHA-256 of the token, never the token', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const rows = await sessionsOf(fx.db, account.personId);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.id_hash).toBe(await sha256Hex(token));
    expect(JSON.stringify(rows)).not.toContain(token);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('grants the 30-day idle and 90-day absolute lifetimes, with the password just proven (D-040)', async () => {
    const account = await fx.account();
    const before = Date.now();
    const token = await fx.signIn(account);
    const row = await sessionOfToken(fx.db, token);
    expect(row?.absolute_expires_at).toBeGreaterThanOrEqual(before + 90 * DAY);
    expect(row?.idle_expires_at).toBeGreaterThanOrEqual(before + 30 * DAY);
    expect(row?.idle_expires_at).toBeLessThanOrEqual(Date.now() + 30 * DAY);
    expect(row?.reauth_at).toBeGreaterThanOrEqual(before);
  });

  it.each([
    [['student'], 'student'],
    [['student', 'parent'], 'parent'],
    [['teacher', 'student', 'parent'], 'teacher'],
    [['parent', 'teacher'], 'teacher'],
  ] as const)('starts a user holding %j in the role %s', async (roles, expected) => {
    const account = await fx.account({ roles });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(await json(response)).toMatchObject({ activeRole: expected, roles: [...roles].sort() });
  });

  it('reports a forced password change', async () => {
    const account = await fx.account({ mustChangePassword: true });
    expect(await json(await fx.login(account.loginCode, PASSWORD))).toMatchObject({
      mustChangePassword: true,
    });
  });

  it('refuses a temporary password that ran out, only after checking it, and ends what was presented', async () => {
    const account = await fx.account({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() - 1,
    });
    // A wrong password learns nothing about the expiry.
    expect(await json(await fx.login(account.loginCode, WRONG))).toMatchObject({
      code: 'invalid_credentials',
    });
    const other = await fx.account();
    const presented = await fx.signIn(other);
    fx.spy.calls.derive = 0;
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      token: presented,
    });
    expect(response.status).toBe(403);
    expect(await json(response)).toMatchObject({ code: 'temporary_password_expired' });
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(tokenFrom(response) ?? '').toBe('');
    expect(fx.spy.calls.derive).toBe(1);
    expect(await sessionOfToken(fx.db, presented)).toBeNull();
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
    expect((await fx.throttleRow(account.loginCode))?.consecutive_failures).toBe(0);
  });

  it('refuses an admin whose temporary password ran out before any second-factor step', async () => {
    const account = await fx.account({
      roles: ['admin'],
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() - 1,
    });
    const response = await fx.login(account.loginCode, PASSWORD);
    expect(await json(response)).toMatchObject({ code: 'temporary_password_expired' });
    expect(response.headers.get('set-cookie')).toBeNull();
  });

  it('ignores the date once the owner has chosen a password, and clears it with the change', async () => {
    const stale = await fx.account({ temporaryPasswordExpiresAt: Date.now() - 1 });
    expect((await fx.login(stale.loginCode, PASSWORD)).status).toBe(200);

    const account = await fx.account({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() + DAY,
    });
    const token = await fx.signIn(account);
    const changed = await send(fx.app, '/api/auth/password', {
      body: { newPassword: 'a wide green valley' },
      token,
    });
    expect(changed.status).toBe(200);
    const row = await fx.db.first(
      sql`SELECT must_change_password AS must, temporary_password_expires_at AS expires
          FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ must: z.number(), expires: z.number().nullable() }),
    );
    expect(row).toEqual({ must: 0, expires: null });
  });

  it('ends a session with its temporary password, so it can no longer change it', async () => {
    const account = await fx.account({
      mustChangePassword: true,
      temporaryPasswordExpiresAt: Date.now() + DAY,
    });
    const token = await fx.signIn(account);
    await fx.db.run(
      sql`UPDATE accounts SET temporary_password_expires_at = ${Date.now() - 1}
          WHERE person_id = ${account.personId}`,
    );
    for (const path of ['/api/auth/reauth', '/api/auth/password']) {
      const body = path.endsWith('reauth')
        ? { password: PASSWORD }
        : { newPassword: 'a wide green valley' };
      expect((await send(fx.app, path, { body, token })).status).toBe(401);
    }
  });

  it('accepts the code in Arabic-Indic digits, and the password in a compatibility form (NFKC)', async () => {
    const account = await fx.account();
    const arabic = account.loginCode.replace(/[0-9]/g, (digit) =>
      String.fromCharCode(0x0660 + Number(digit)),
    );
    const fullWidth = PASSWORD.replace(/[a-z]/g, (letter) =>
      String.fromCharCode(letter.charCodeAt(0) + 0xfee0),
    );
    expect((await fx.login(arabic, fullWidth)).status).toBe(200);
  });

  it('ends the session the browser presented, so a new login never leaves the old one alive (S7)', async () => {
    const account = await fx.account();
    const first = await fx.signIn(account);
    const response = await send(fx.app, '/api/auth/login', {
      body: { code: account.loginCode, password: PASSWORD },
      token: first,
    });
    const second = tokenFrom(response);
    expect(second).not.toBeNull();
    expect(await sessionOfToken(fx.db, first)).toBeNull();
    expect(await sessionsOf(fx.db, account.personId)).toHaveLength(1);
  });

  it('gives an unknown account, a disabled account and a wrong password the same answer, one hash each', async () => {
    const real = await fx.account();
    const corrupt = await fx.account({ passwordHash: 'not-a-hash' });
    const disabled = await fx.account({ status: 'disabled' });
    const shapes: unknown[] = [];
    for (const [code, password] of [
      [real.loginCode, WRONG],
      [disabled.loginCode, PASSWORD],
      ['90000001', PASSWORD],
      [corrupt.loginCode, PASSWORD],
    ] as const) {
      fx.spy.calls.verify = 0;
      fx.spy.calls.derive = 0;
      const response = await fx.login(code, password);
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toBeNull();
      expect(fx.spy.calls.verify).toBe(1);
      // The cost that matters is the Argon2 derive: exactly one on every path, even a corrupt hash.
      expect(fx.spy.calls.derive).toBe(1);
      shapes.push(await sameShape(response));
    }
    expect(shapes[0]).toEqual(shapes[1]);
    expect(shapes[0]).toEqual(shapes[2]);
    expect(shapes[0]).toEqual(shapes[3]);
    expect(shapes[0]).toMatchObject({ status: 401, code: 'invalid_credentials' });
  });

  it('refuses a malformed login code with 422 and no hash, revealing only the public format (S12)', async () => {
    for (const code of ['1234567', '123456789', 'abcdefgh', '1234 5678']) {
      const response = await fx.login(code, PASSWORD);
      expect(response.status).toBe(422);
      expect(await json(response)).toMatchObject({
        code: 'validation_failed',
        issues: [{ path: 'code', code: 'invalid_format' }],
      });
    }
    expect(fx.spy.calls.verify).toBe(0);
  });

  it('refuses a password that is not well-formed Unicode, or over the raw cap, with no hash', async () => {
    const account = await fx.account();
    const lone = await fx.login(account.loginCode, 'abc\ud800def');
    expect(lone.status).toBe(422);
    expect(await json(lone)).toMatchObject({
      issues: [{ path: 'password', code: 'invalid_format' }],
    });
    const long = await fx.login(account.loginCode, 'a'.repeat(513));
    expect(long.status).toBe(400);
    expect(await json(long)).toMatchObject({ code: 'validation_failed' });
    expect(fx.spy.calls.verify).toBe(0);
  });

  it('applies the per-IP limit before anything else, and sends the client address as the key', async () => {
    const account = await fx.account();
    fx.limiter.denied = true;
    const response = await fx.login(account.loginCode, PASSWORD, {
      'CF-Connecting-IP': '203.0.113.9',
    });
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await json(response)).toMatchObject({ code: 'too_many_attempts' });
    expect(fx.limiter.keys).toEqual(['203.0.113.9']);
    expect(fx.spy.calls.verify).toBe(0);
    expect(await fx.throttleRow(account.loginCode)).toBeNull();
  });

  it('skips the per-IP limit when there is no client address (local development only)', async () => {
    const account = await fx.account();
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(200);
    expect(fx.limiter.keys).toEqual([]);
  });

  it('never puts the code or the password in the throttle table', async () => {
    const account = await fx.account();
    await fx.login(account.loginCode, WRONG);
    const row = await fx.throttleRow(account.loginCode);
    expect(row?.consecutive_failures).toBe(1);
    const dump = await fx.db.all(
      sql`SELECT code_hmac AS value FROM login_throttle`,
      z.object({ value: z.string() }),
    );
    expect(dump.every((entry) => /^[0-9a-f]{64}$/.test(entry.value))).toBe(true);
    expect(dump.some((entry) => entry.value.includes(account.loginCode))).toBe(false);
  });
});

describe('GET /api/auth/me', () => {
  it('returns the signed-in user', async () => {
    const account = await fx.account({
      roles: ['teacher', 'parent'],
      fullName: 'Synthetic Teacher',
    });
    const token = await fx.signIn(account);
    const response = await send(fx.app, '/api/auth/me', { token });
    expect(response.status).toBe(200);
    expect(await json(response)).toEqual({
      personId: account.personId,
      fullName: 'Synthetic Teacher',
      gender: 'female',
      activeRole: 'teacher',
      roles: ['parent', 'teacher'],
      mustChangePassword: false,
    });
  });

  it('answers 401 without a session, and clears a cookie that no longer matches one', async () => {
    const signedOut = await send(fx.app, '/api/auth/me');
    expect(signedOut.status).toBe(401);
    expect(await json(signedOut)).toMatchObject({ code: 'unauthenticated' });
    expect(signedOut.headers.get('set-cookie')).toBeNull();

    const stale = await send(fx.app, '/api/auth/me', { token: 'B'.repeat(43) });
    expect(stale.status).toBe(401);
    expect(stale.headers.get('set-cookie')).toBe(
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    );
  });

  it('answers 401 and clears a malformed cookie without reading the database', async () => {
    const response = await send(fx.app, '/api/auth/me', {
      headers: { Cookie: '__Host-session=not-a-token' },
    });
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
  });
});

describe('POST /api/auth/logout', () => {
  it('ends the session at once, and clears the cookie with the same attributes', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);
    const response = await send(fx.app, '/api/auth/logout', { method: 'POST', token });
    expect(response.status).toBe(204);
    expect(response.headers.get('set-cookie')).toBe(
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    );
    expect(await sessionOfToken(fx.db, token)).toBeNull();
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(401);
    expect(
      fx
        .events()
        .some((e) => e['event'] === 'auth.logged_out' && e['personId'] === account.personId),
    ).toBe(true);
  });

  it('is idempotent and always clears the cookie, signed in or not', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    for (const sent of [token, token, null]) {
      const response = await send(fx.app, '/api/auth/logout', { method: 'POST', token: sent });
      expect(response.status).toBe(204);
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    }
  });

  it("ends only the presented session: another user's session survives", async () => {
    const [a, b] = [await fx.account(), await fx.account()];
    const [tokenA, tokenB] = [await fx.signIn(a), await fx.signIn(b)];
    await send(fx.app, '/api/auth/logout', { method: 'POST', token: tokenA });
    expect((await send(fx.app, '/api/auth/me', { token: tokenB })).status).toBe(200);
  });
});

describe('forced password change', () => {
  it('blocks every authenticated route except me, reauth, logout and the change itself', async () => {
    const account = await fx.account({ mustChangePassword: true, roles: ['teacher', 'parent'] });
    const token = await fx.signIn(account);
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);
    for (const [path, body] of [['/api/auth/role', { role: 'parent' }]] as const) {
      const blocked = await send(fx.app, path, { body, token });
      expect(blocked.status, path).toBe(403);
      expect(await json(blocked), path).toMatchObject({ code: 'password_change_required' });
    }
    expect((await send(fx.app, '/api/auth/logout', { method: 'POST', token })).status).toBe(204);
  });

  it('lets a stale session prove the password and then change it, end to end (R1)', async () => {
    const account = await fx.account({ mustChangePassword: true });
    const stale = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      reauthAt: Date.now() - 10 * 60_000,
    });
    const early = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token: stale,
    });
    expect(early.status).toBe(403);
    expect(await json(early)).toMatchObject({ code: 'reauth_required' });
    const proved = await send(fx.app, '/api/auth/reauth', {
      body: { password: PASSWORD },
      token: stale,
    });
    expect(proved.status).toBe(200);
    const fresh = tokenFrom(proved);
    const changed = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token: fresh,
    });
    expect(changed.status).toBe(200);
    expect(await json(changed)).toMatchObject({ mustChangePassword: false });
  });

  it('is cleared by the change, which also signs the user in with a fresh session', async () => {
    const account = await fx.account({ mustChangePassword: true });
    const token = await fx.signIn(account);
    const changed = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token,
    });
    expect(changed.status).toBe(200);
    expect(await json(changed)).toMatchObject({ mustChangePassword: false });
    const fresh = tokenFrom(changed);
    expect(fresh).not.toBeNull();
    expect(
      (await send(fx.app, '/api/auth/role', { body: { role: 'student' }, token: fresh })).status,
    ).toBe(200);
  });
});

describe('POST /api/auth/password', () => {
  it('changes the password, ends every session of the account and issues a fresh one (fixation)', async () => {
    const account = await fx.account();
    const bystander = await fx.account();
    const [tokenA, tokenB, tokenOther] = [
      await fx.signIn(account),
      await fx.signIn(account),
      await fx.signIn(bystander),
    ];
    fx.spy.calls.hash = 0;
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token: tokenA,
    });
    expect(response.status).toBe(200);
    expect(fx.spy.calls.hash).toBe(1);
    const fresh = tokenFrom(response);
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(tokenA);
    expect((await send(fx.app, '/api/auth/me', { token: tokenA })).status).toBe(401);
    expect((await send(fx.app, '/api/auth/me', { token: tokenB })).status).toBe(401);
    expect((await send(fx.app, '/api/auth/me', { token: fresh })).status).toBe(200);
    // Another user's session is untouched.
    expect((await send(fx.app, '/api/auth/me', { token: tokenOther })).status).toBe(200);
    // The new password signs in; the old one no longer does.
    expect((await fx.login(account.loginCode, NEW_PASSWORD)).status).toBe(200);
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(401);
    // A fresh lifetime was granted.
    const row = await sessionOfToken(fx.db, fresh ?? '');
    expect(row?.absolute_expires_at).toBeGreaterThanOrEqual(Date.now() + 90 * DAY - 60_000);
  });

  it('stores an Argon2id hash with the current parameters, never the password', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    await send(fx.app, '/api/auth/password', { body: { newPassword: NEW_PASSWORD }, token });
    const row = await fx.db.first(
      sql`SELECT password_hash AS hash FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ hash: z.string() }),
    );
    expect(row?.hash).toMatch(/^\$argon2id\$v=19\$m=7168,t=5,p=1\$/);
    expect(row?.hash).not.toContain(NEW_PASSWORD);
    expect(await realHasher.verify(row?.hash ?? '', NEW_PASSWORD)).toBe(true);
  });

  it('needs a re-authentication within five minutes, then accepts one', async () => {
    const account = await fx.account();
    const old = await fx.signIn(account);
    await fx.db.run(
      sql`UPDATE sessions SET reauth_at = ${Date.now() - 6 * 60_000} WHERE id_hash = ${await sha256Hex(old)}`,
    );
    const refused = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token: old,
    });
    expect(refused.status).toBe(403);
    expect(await json(refused)).toMatchObject({ code: 'reauth_required' });
    expect(fx.spy.calls.hash).toBe(0);

    const reauth = await send(fx.app, '/api/auth/reauth', {
      body: { password: PASSWORD },
      token: old,
    });
    expect(reauth.status).toBe(200);
    const renewed = tokenFrom(reauth);
    expect(renewed).not.toBeNull();
    expect(
      (
        await send(fx.app, '/api/auth/password', {
          body: { newPassword: NEW_PASSWORD },
          token: renewed,
        })
      ).status,
    ).toBe(200);
  });

  it('treats a session that never proved its password as needing re-authentication', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    await fx.db.run(
      sql`UPDATE sessions SET reauth_at = NULL WHERE id_hash = ${await sha256Hex(token)}`,
    );
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token,
    });
    expect(response.status).toBe(403);
  });

  it('refuses a weak password with its reasons, and hashes nothing', async () => {
    const account = await fx.account({ fullName: 'Synthetic Learner' });
    await fx.db.run(
      sql`INSERT OR IGNORE INTO password_blocklist (hash) VALUES (${await blocklistKey('sunny morning song')})`,
    );
    const token = await fx.signIn(account);
    const cases: [string, string[]][] = [
      ['short', ['too_short']],
      ['x'.repeat(129), ['too_long']],
      [`my code ${account.loginCode} ok`, ['contains_context']],
      ['I am the synthetic one', ['contains_context']],
      ['password 1234567', ['contains_context']],
      ['Dar Al-Waqar students', ['contains_context']],
      ['Sunny Morning Song', ['common']],
    ];
    for (const [password, expected] of cases) {
      const response = await send(fx.app, '/api/auth/password', {
        body: { newPassword: password },
        token,
      });
      expect(response.status, password).toBe(422);
      const body = await json(response);
      expect(body['code']).toBe('password_rejected');
      expect((body['issues'] as { code: string }[]).map((issue) => issue.code)).toEqual(expected);
    }
    expect(fx.spy.calls.hash).toBe(0);
  });
});

describe('POST /api/auth/role', () => {
  it('switches to a held role, rotating the token and carrying the absolute expiry (S6)', async () => {
    const account = await fx.account({ roles: ['teacher', 'parent'] });
    const old = await fx.signIn(account);
    const before = await sessionOfToken(fx.db, old);
    const response = await send(fx.app, '/api/auth/role', { body: { role: 'parent' }, token: old });
    expect(response.status).toBe(200);
    expect(await json(response)).toMatchObject({ activeRole: 'parent' });
    const fresh = tokenFrom(response);
    expect(fresh).not.toBeNull();
    expect(fresh).not.toBe(old);
    expect(await sessionOfToken(fx.db, old)).toBeNull();
    expect((await send(fx.app, '/api/auth/me', { token: old })).status).toBe(401);
    const after = await sessionOfToken(fx.db, fresh ?? '');
    expect(after?.active_role).toBe('parent');
    expect(after?.absolute_expires_at).toBe(before?.absolute_expires_at);
    expect(after?.reauth_at).toBe(before?.reauth_at);
    expect(await sessionsOf(fx.db, account.personId)).toHaveLength(1);
  });

  it('refuses a role the account does not hold', async () => {
    const account = await fx.account({ roles: ['teacher'] });
    const token = await fx.signIn(account);
    for (const role of ['parent', 'admin']) {
      const response = await send(fx.app, '/api/auth/role', { body: { role }, token });
      expect(response.status, role).toBe(403);
      expect(await json(response)).toMatchObject({ code: 'forbidden' });
    }
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);
  });

  it('refuses an unknown role value as a validation error', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    expect(
      (await send(fx.app, '/api/auth/role', { body: { role: 'superuser' }, token })).status,
    ).toBe(400);
  });

  it('cannot be used to take on a role that another user holds', async () => {
    const teacher = await fx.account({ roles: ['teacher'] });
    const student = await fx.account({ roles: ['student'] });
    const token = await fx.signIn(student);
    const response = await send(fx.app, '/api/auth/role', {
      body: { role: teacher.roles[0] },
      token,
    });
    expect(response.status).toBe(403);
  });
});

describe('POST /api/auth/reauth', () => {
  it('rotates the token and records the proof of the password (S6)', async () => {
    const account = await fx.account();
    const old = await fx.signIn(account);
    await fx.db.run(
      sql`UPDATE sessions SET reauth_at = ${Date.now() - 60 * 60_000} WHERE id_hash = ${await sha256Hex(old)}`,
    );
    const before = await sessionOfToken(fx.db, old);
    const response = await send(fx.app, '/api/auth/reauth', {
      body: { password: PASSWORD },
      token: old,
    });
    expect(response.status).toBe(200);
    const fresh = tokenFrom(response);
    expect(await sessionOfToken(fx.db, old)).toBeNull();
    const after = await sessionOfToken(fx.db, fresh ?? '');
    expect(after?.reauth_at).toBeGreaterThan(before?.reauth_at ?? Number.MAX_SAFE_INTEGER);
    expect(after?.absolute_expires_at).toBe(before?.absolute_expires_at);
  });

  it('refuses a wrong password with the login error, and counts it against the same throttle (B2)', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const response = await send(fx.app, '/api/auth/reauth', { body: { password: WRONG }, token });
    expect(response.status).toBe(401);
    expect(await json(response)).toMatchObject({ code: 'invalid_credentials' });
    // The session is still valid, so its cookie must not be cleared.
    expect(response.headers.get('set-cookie')).toBeNull();
    expect((await fx.throttleRow(account.loginCode))?.consecutive_failures).toBeGreaterThanOrEqual(
      1,
    );
    expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);
  });

  it('shares its throttle with login: five wrong proofs delay the next login, and no hash runs (B2)', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect(
        (await send(fx.app, '/api/auth/reauth', { body: { password: WRONG }, token })).status,
      ).toBe(401);
    }
    fx.spy.calls.verify = 0;
    const login = await fx.login(account.loginCode, PASSWORD);
    expect(login.status).toBe(429);
    const again = await send(fx.app, '/api/auth/reauth', { body: { password: PASSWORD }, token });
    expect(again.status).toBe(429);
    expect(fx.spy.calls.verify).toBe(0);
  });

  it('shares the throttle with the password change: a delayed account hashes nothing (B2)', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    for (let attempt = 0; attempt < 5; attempt += 1) {
      await fx.login(account.loginCode, WRONG);
    }
    fx.spy.calls.hash = 0;
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token,
    });
    expect(response.status).toBe(429);
    expect(Number(response.headers.get('retry-after'))).toBeGreaterThanOrEqual(1);
    expect(fx.spy.calls.hash).toBe(0);
  });

  it('refuses a malformed password without hashing', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    fx.spy.calls.verify = 0;
    const response = await send(fx.app, '/api/auth/reauth', {
      body: { password: 'a\ud800' },
      token,
    });
    expect(response.status).toBe(422);
    expect(fx.spy.calls.verify).toBe(0);
  });
});

describe('authorization of every authenticated endpoint', () => {
  const endpoints = [
    { path: '/api/auth/me', method: 'GET' as const, body: undefined },
    { path: '/api/auth/password', method: 'POST' as const, body: { newPassword: NEW_PASSWORD } },
    { path: '/api/auth/role', method: 'POST' as const, body: { role: 'student' } },
    { path: '/api/auth/reauth', method: 'POST' as const, body: { password: PASSWORD } },
  ];

  it.each(endpoints)(
    '$method $path: signed out is 401, and the body is not read first',
    async ({ path, method }) => {
      // An invalid body must still give 401: the access guard runs before validation.
      const response = await send(fx.app, path, {
        method,
        ...(method === 'POST' ? { body: { nonsense: true } } : {}),
      });
      expect(response.status).toBe(401);
      expect(await json(response)).toMatchObject({ code: 'unauthenticated' });
    },
  );

  it.each(endpoints)(
    '$method $path: a token that is expired, revoked or unknown is 401',
    async ({ path, method, body }) => {
      const account = await fx.account();
      const expired = await seedSession(fx.db, {
        personId: account.personId,
        role: 'student',
        idleExpiresAt: Date.now() - 1,
      });
      const revoked = await fx.signIn(account);
      await send(fx.app, '/api/auth/logout', { method: 'POST', token: revoked });
      for (const token of [expired, revoked, 'C'.repeat(43)]) {
        const response = await send(fx.app, path, {
          method,
          token,
          ...(body === undefined ? {} : { body }),
        });
        expect(response.status).toBe(401);
      }
    },
  );

  it.each([
    ['an admin', ['admin'], 'admin'],
    ['an admin who is also a teacher, active as admin', ['admin', 'teacher'], 'admin'],
    ['an admin who is also a teacher, active as teacher', ['admin', 'teacher'], 'teacher'],
  ] as const)(
    'every endpoint refuses a session of %s with 401 while the second factor is missing (B5, T0.5b)',
    async (_label, roles, active) => {
      const account = await fx.account({ roles });
      const token = await seedSession(fx.db, {
        personId: account.personId,
        role: active,
        mfaAt: null,
      });
      for (const { path, method, body } of endpoints) {
        const response = await send(fx.app, path, {
          method,
          token,
          ...(body === undefined ? {} : { body }),
        });
        expect(response.status, path).toBe(401);
        expect(await json(response), path).toMatchObject({ code: 'unauthenticated' });
      }
    },
  );

  it.each(['student', 'parent', 'teacher'] as const)(
    'every non-admin role may reach /me and /reauth (%s); role rules arrive with T0.6',
    async (role) => {
      const account = await fx.account({ roles: [role] });
      const token = await fx.signIn(account);
      expect((await send(fx.app, '/api/auth/me', { token })).status).toBe(200);
      expect(
        (await send(fx.app, '/api/auth/reauth', { body: { password: PASSWORD }, token })).status,
      ).toBe(200);
    },
  );

  it("acts only on the caller's own account: another user's password never reauthenticates you", async () => {
    const [a, b] = [await fx.account(), await fx.account()];
    const other = await realHasher.hash('another password entirely');
    await fx.db.run(
      sql`UPDATE accounts SET password_hash = ${other} WHERE person_id = ${b.personId}`,
    );
    const token = await fx.signIn(a);
    const response = await send(fx.app, '/api/auth/reauth', {
      body: { password: 'another password entirely' },
      token,
    });
    expect(response.status).toBe(401);
    const me = await send(fx.app, '/api/auth/me', { token });
    expect(await json(me)).toMatchObject({ personId: a.personId });
  });
});

describe('secrets never reach responses or logs', () => {
  it('keeps a password, a token and a login code out of every response body and log line', async () => {
    const account = await fx.account();
    const before = fx.lines.length;
    const bodies: string[] = [];
    const failure = await fx.login(account.loginCode, `${SECRET_MARKER}-wrong`);
    bodies.push(await failure.text());
    const success = await fx.login(account.loginCode, PASSWORD);
    const token = tokenFrom(success) ?? '';
    bodies.push(await success.text());
    const rejected = await send(fx.app, '/api/auth/password', {
      body: { newPassword: SECRET_MARKER },
      token,
    });
    bodies.push(await rejected.text());
    const output = [...bodies, ...fx.lines.slice(before)].join('\n');
    for (const secret of [SECRET_MARKER, PASSWORD, token, account.loginCode]) {
      expect(output).not.toContain(secret);
    }
    const events = fx
      .events()
      .slice(before)
      .map((line) => line['event']);
    expect(events).toEqual(expect.arrayContaining(['auth.login_failed', 'auth.login_succeeded']));
  });
});

describe('the per-IP limit on every password check (D-025)', () => {
  const IP = { 'cf-connecting-ip': '203.0.113.7' };

  it('refuses /reauth and /password with 429 and no hash when the address is limited', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    fx.limiter.denied = true;
    for (const [path, body] of [
      ['/api/auth/reauth', { password: PASSWORD }],
      ['/api/auth/password', { newPassword: NEW_PASSWORD }],
    ] as const) {
      fx.spy.calls.derive = 0;
      const response = await send(fx.app, path, { body, token, headers: IP });
      expect(response.status, path).toBe(429);
      expect(await json(response), path).toMatchObject({ code: 'too_many_attempts' });
      expect(fx.spy.calls.derive, path).toBe(0);
    }
    expect(fx.limiter.keys).toEqual(['203.0.113.7', '203.0.113.7']);
    expect((await fx.throttleRow(account.loginCode))?.consecutive_failures ?? 0).toBe(0);
  });

  it('lets them through when the address is within the limit, and skips the limiter without one', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const withIp = await send(fx.app, '/api/auth/reauth', {
      body: { password: PASSWORD },
      token,
      headers: IP,
    });
    expect(withIp.status).toBe(200);
    expect(fx.limiter.keys).toEqual(['203.0.113.7']);
    fx.limiter.keys.length = 0;
    fx.limiter.denied = true;
    const without = await send(fx.app, '/api/auth/reauth', {
      body: { password: PASSWORD },
      token: tokenFrom(withIp),
    });
    expect(without.status).toBe(200);
    expect(fx.limiter.keys).toEqual([]);
  });
});

describe('an account that changes while a sign-in is in flight (D-114)', () => {
  /** Starts a sign-in, runs `meanwhile` once its password check has begun, then lets it finish. */
  async function signInDuring(
    code: string,
    token: string | null,
    meanwhile: () => Promise<unknown>,
  ): Promise<Response> {
    let open: () => void = () => {};
    fx.spy.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    try {
      const pending = send(fx.app, '/api/auth/login', {
        body: { code, password: PASSWORD },
        ...(token === null ? {} : { token }),
      });
      for (let waited = 0; fx.spy.calls.verify < 1 && waited < 200; waited += 1) {
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
      expect(fx.spy.calls.verify).toBe(1);
      await meanwhile();
      open();
      return await pending;
    } finally {
      open();
      fx.spy.gate = null;
    }
  }

  it('opens no session when the password is changed, and keeps the one the change issued', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    fx.spy.calls.verify = 0;
    let changed: Response | undefined;
    const response = await signInDuring(account.loginCode, null, async () => {
      changed = await send(fx.app, '/api/auth/password', {
        body: { newPassword: NEW_PASSWORD },
        token,
      });
    });
    expect(changed?.status).toBe(200);
    expect(response.status).toBe(503);
    expect(response.headers.get('retry-after')).toBe('1');
    expect(await json(response)).toMatchObject({ code: 'service_busy' });
    expect(tokenFrom(response)).toBeNull();
    const kept = changed === undefined ? null : tokenFrom(changed);
    expect((await sessionsOf(fx.db, account.personId)).map((row) => row.id_hash)).toEqual([
      await sha256Hex(kept ?? ''),
    ]);
    // Trying again reads the new state: the old password is simply wrong, the new one signs in.
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(401);
    expect((await fx.login(account.loginCode, NEW_PASSWORD)).status).toBe(200);
  });

  it('opens no session when the account is disabled, and clears the cookie it ended', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    fx.spy.calls.verify = 0;
    const response = await signInDuring(account.loginCode, token, () =>
      fx.db.run(sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${account.personId}`),
    );
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.headers.getSetCookie()).toEqual([
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    ]);
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
  });
});

describe('a session that ends while a request is in flight', () => {
  it('answers 401 and clears the cookie when a logout lands during /reauth, creating no session', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    let open: () => void = () => {};
    fx.spy.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    fx.spy.calls.verify = 0;
    const pending = send(fx.app, '/api/auth/reauth', { body: { password: PASSWORD }, token });
    for (let waited = 0; fx.spy.calls.verify < 1 && waited < 200; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    await send(fx.app, '/api/auth/logout', { method: 'POST', token });
    open();
    fx.spy.gate = null;
    const response = await pending;
    expect(response.status).toBe(401);
    expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
  });

  it('answers 401 and clears the cookie when the account is disabled during /password, changing nothing', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const before = await fx.db.first(
      sql`SELECT password_hash AS h FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ h: z.string() }),
    );
    fx.spy.beforeHash = async () => {
      await fx.db.run(
        sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${account.personId}`,
      );
    };
    try {
      const response = await send(fx.app, '/api/auth/password', {
        body: { newPassword: NEW_PASSWORD },
        token,
      });
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    } finally {
      fx.spy.beforeHash = null;
    }
    const after = await fx.db.first(
      sql`SELECT password_hash AS h FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ h: z.string() }),
    );
    expect(after).toEqual(before);
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
  });

  it('changes nothing and issues no session when the session is ended during /password (D-096)', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const before = await fx.db.first(
      sql`SELECT password_hash AS h FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ h: z.string() }),
    );
    // A revocation (a peer reset, a recovery) that commits while the new password is hashed.
    fx.spy.beforeHash = async () => {
      await fx.db.run(sql`DELETE FROM sessions WHERE person_id = ${account.personId}`);
    };
    try {
      const response = await send(fx.app, '/api/auth/password', {
        body: { newPassword: NEW_PASSWORD },
        token,
      });
      expect(response.status).toBe(401);
      expect(response.headers.get('set-cookie')).toContain('Max-Age=0');
    } finally {
      fx.spy.beforeHash = null;
    }
    const after = await fx.db.first(
      sql`SELECT password_hash AS h FROM accounts WHERE person_id = ${account.personId}`,
      z.object({ h: z.string() }),
    );
    expect(after).toEqual(before);
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
  });
});
