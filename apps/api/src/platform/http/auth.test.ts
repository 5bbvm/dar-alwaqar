// The session cookie, the lazy session lookup and the guards of `authenticated` routes (D-080).

import { describe, expect, it } from 'vitest';
import { createApp } from '../../app.ts';
import { createFixture, sharedDb, TEST_ACCOUNTS } from '../../testing/accounts-fixture.workerd.ts';
import { recordingDatabase, seedSession, send } from '../../testing/harness.ts';
import { testModule } from '../../testing/test-modules.ts';
import { NO_ERROR_COUNTER } from '../observability/error-counter.ts';
import { NO_PUSH } from '../push/transport.ts';
import { UNAVAILABLE_OBJECT_READER } from '../storage/object-store.ts';
import {
  clearedSessionCookie,
  isSessionToken,
  requirePrincipal,
  requireRecentReauth,
  sessionCookie,
} from './auth.ts';
import type { Principal } from './principal.ts';

const fx = createFixture(TEST_ACCOUNTS, [testModule]);
const MINUTE = 60_000;

describe('cookies', () => {
  it('formats the session cookie with every required attribute and no Domain', () => {
    expect(sessionCookie('T'.repeat(43), 7776000)).toBe(
      `__Host-session=${'T'.repeat(43)}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=7776000`,
    );
  });

  it('floors the lifetime and never sends a negative one', () => {
    expect(sessionCookie('T'.repeat(43), 59.9)).toContain('Max-Age=59');
    expect(sessionCookie('T'.repeat(43), -5)).toContain('Max-Age=0');
  });

  it('clears the cookie with matching attributes', () => {
    expect(clearedSessionCookie()).toBe(
      '__Host-session=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0',
    );
  });

  it('accepts exactly 43 base64url characters as a token', () => {
    expect(isSessionToken('A'.repeat(43))).toBe(true);
    expect(isSessionToken('a-_9'.repeat(10) + 'abc')).toBe(true);
    for (const bad of [
      '',
      'A'.repeat(42),
      'A'.repeat(44),
      `${'A'.repeat(42)}=`,
      `${'A'.repeat(42)}+`,
      `${'A'.repeat(42)} `,
    ]) {
      expect(isSessionToken(bad), bad).toBe(false);
    }
  });
});

describe('the access guard', () => {
  it('lets a signed-in caller through and hands the handler their principal', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const response = await send(fx.app, '/api/test/guarded', { token });
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ personId: account.personId });
  });

  it('answers 401 and clears a cookie that does not resolve; a request with no cookie sets nothing', async () => {
    const stale = await send(fx.app, '/api/test/guarded', { token: 'E'.repeat(43) });
    expect(stale.status).toBe(401);
    expect(stale.headers.get('set-cookie')).toBe(clearedSessionCookie());
    const none = await send(fx.app, '/api/test/guarded');
    expect(none.status).toBe(401);
    expect(none.headers.get('set-cookie')).toBeNull();
  });

  it('blocks a caller who owes a password change, except on a route that allows it', async () => {
    const account = await fx.account({ mustChangePassword: true });
    const token = await fx.signIn(account);
    const blocked = await send(fx.app, '/api/test/guarded', { token });
    expect(blocked.status).toBe(403);
    expect(await blocked.json()).toMatchObject({ code: 'password_change_required' });
    expect((await send(fx.app, '/api/test/during-change', { token })).status).toBe(200);
  });

  it('resolves the session once per request and not at all for a malformed cookie', async () => {
    const recorder = recordingDatabase(sharedDb);
    const probe = createFixture();
    const account = await probe.account();
    const token = await seedSession(sharedDb, { personId: account.personId, role: 'student' });
    const app = createApp(
      {
        config: probe.config,
        db: recorder.db,
        passwordHasher: probe.spy,
        loginIpLimiter: probe.limiter,
        backups: UNAVAILABLE_OBJECT_READER,
        reportIpLimiter: probe.limiter,
        errors: NO_ERROR_COUNTER,
        push: NO_PUSH,
      },
      { logSink: () => {}, extraModules: [testModule] },
    );
    recorder.reads.length = 0;
    await send(app, '/api/auth/me', { token });
    const sessionReads = recorder.reads.filter((text) =>
      text.includes('FROM sessions s JOIN accounts'),
    );
    expect(sessionReads).toHaveLength(1);
    // A role-checked route with an ownership policy adds no read for authorization: the session
    // read, plus the resource's own read (the policy is its predicate), and nothing else.
    recorder.reads.length = 0;
    const own = await send(app, `/api/test/records/${account.personId}`, { token });
    expect(own.status).toBe(200);
    expect(
      recorder.reads.filter((text) => text.includes('FROM sessions s JOIN accounts')),
    ).toHaveLength(1);
    expect(recorder.reads).toHaveLength(2);
    // A role the route refuses is answered from the session read alone.
    const parent = await probe.account({ roles: ['parent'] });
    const parentToken = await seedSession(sharedDb, { personId: parent.personId, role: 'parent' });
    recorder.reads.length = 0;
    expect(
      (await send(app, `/api/test/records/${parent.personId}`, { token: parentToken })).status,
    ).toBe(403);
    expect(recorder.reads).toHaveLength(1);
    recorder.reads.length = 0;
    await send(app, '/api/auth/me', { headers: { Cookie: '__Host-session=malformed' } });
    expect(recorder.reads).toEqual([]);
  });
});

describe('requireRecentReauth (D-040)', () => {
  const principal = (reauthAt: number | null): Principal => ({
    personId: 'p'.repeat(32),
    activeRole: 'student',
    roles: ['student'],
    mustChangePassword: false,
    sessionKey: 'k'.repeat(64),
    absoluteExpiresAt: Date.now() + 1000,
    mfaAt: null,
    reauthAt,
  });

  it('accepts a proof inside the window, exactly at its edge, and refuses outside or none', () => {
    const now = Date.now();
    expect(() => requireRecentReauth(principal(now - MINUTE), 5 * MINUTE, now)).not.toThrow();
    expect(() => requireRecentReauth(principal(now - 5 * MINUTE), 5 * MINUTE, now)).not.toThrow();
    expect(() => requireRecentReauth(principal(now - 5 * MINUTE - 1), 5 * MINUTE, now)).toThrow(
      expect.objectContaining({ code: 'reauth_required', status: 403 }),
    );
    expect(() => requireRecentReauth(principal(null), 5 * MINUTE, now)).toThrow(
      expect.objectContaining({ code: 'reauth_required' }),
    );
  });

  it('protects a route declared with reauthWithinMs, and a re-authentication unlocks it', async () => {
    const account = await fx.account();
    const token = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      reauthAt: Date.now() - 10 * MINUTE,
    });
    const refused = await send(fx.app, '/api/test/sensitive', { body: { name: 'x' }, token });
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({ code: 'reauth_required' });
    const fresh = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      reauthAt: Date.now() - MINUTE,
    });
    expect(
      (await send(fx.app, '/api/test/sensitive', { body: { name: 'x' }, token: fresh })).status,
    ).toBe(200);
  });
});

describe('requirePrincipal', () => {
  it('fails loudly when a handler runs without a guard', () => {
    expect(() => requirePrincipal({ var: { principal: undefined } })).toThrow('No principal');
  });
});
