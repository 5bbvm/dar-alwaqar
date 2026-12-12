// Session resolution and the hash cap, through the real app and database.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { sql } from '../../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionOfToken,
  sessionsOf,
  sharedDb,
  TEST_ACCOUNTS,
} from '../../../testing/accounts-fixture.workerd.ts';
import { seedAccount, seedSession, send, tokenFrom } from '../../../testing/harness.ts';
import { createRoleStatements, createSessionResolver } from '../index.ts';

const fx = createFixture();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const me = (token: string) => send(fx.app, '/api/auth/me', { token });

describe('session resolution', () => {
  it('refuses a session past its idle expiry, and one past its absolute expiry', async () => {
    const account = await fx.account();
    const idle = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      idleExpiresAt: Date.now() - 1,
    });
    const absolute = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      absoluteExpiresAt: Date.now() - 1,
    });
    const live = await seedSession(fx.db, { personId: account.personId, role: 'student' });
    expect((await me(idle)).status).toBe(401);
    expect((await me(absolute)).status).toBe(401);
    expect((await me(live)).status).toBe(200);
  });

  it('refuses a session the moment its account is disabled', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    expect((await me(token)).status).toBe(200);
    await fx.db.run(
      sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${account.personId}`,
    );
    expect((await me(token)).status).toBe(401);
  });

  it('refuses a session whose active role is no longer held, at once', async () => {
    const account = await fx.account({ roles: ['teacher', 'parent'] });
    const token = await fx.signIn(account);
    expect((await me(token)).status).toBe(200);
    await fx.db.run(
      sql`DELETE FROM account_roles WHERE person_id = ${account.personId} AND role = 'teacher'`,
    );
    expect((await me(token)).status).toBe(401);
  });

  it('ends every session when a role is granted, so the old token gives 401 and a new sign-in shows the role', async () => {
    const account = await fx.account({ roles: ['student'] });
    const first = await fx.signIn(account);
    const second = await fx.signIn(account);
    await fx.db.commit(createRoleStatements({ db: fx.db }).grant(account.personId, 'parent'));
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
    expect((await me(first)).status).toBe(401);
    expect((await me(second)).status).toBe(401);
    const fresh = await fx.signIn(account);
    const body = (await (await me(fresh)).json()) as { roles: string[] };
    expect(body.roles).toEqual(['parent', 'student']);
  });

  it('ends every session when a role is revoked, and refuses to revoke the last role', async () => {
    const account = await fx.account({ roles: ['student', 'parent'] });
    const token = await fx.signIn(account);
    const roles = createRoleStatements({ db: fx.db });
    await fx.db.commit(await roles.revoke(account.personId, 'parent'));
    expect(await sessionsOf(fx.db, account.personId)).toEqual([]);
    expect((await me(token)).status).toBe(401);
    // Only one role left: revoking it is refused, and nothing is written.
    const again = await fx.signIn(account);
    await expect(roles.revoke(account.personId, 'student')).rejects.toThrow('last role');
    await expect(roles.revoke(account.personId, 'parent')).rejects.toThrow('does not hold');
    expect((await me(again)).status).toBe(200);
  });

  it('keeps the last role even when two revocations race (the statement guards the count)', async () => {
    const account = await fx.account({ roles: ['student', 'parent'] });
    const roles = createRoleStatements({ db: fx.db });
    const [revokeParent, revokeStudent] = await Promise.all([
      roles.revoke(account.personId, 'parent'),
      roles.revoke(account.personId, 'student'),
    ]);
    await fx.db.commit(revokeParent);
    await fx.db.commit(revokeStudent);
    const left = await fx.db.all(
      sql`SELECT role FROM account_roles WHERE person_id = ${account.personId}`,
      z.object({ role: z.string() }),
    );
    expect(left).toHaveLength(1);
  });

  it('slides the idle expiry, writing at most once every five minutes', async () => {
    const account = await fx.account();
    const recent = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      lastSeenAt: Date.now() - 2 * MINUTE,
      idleExpiresAt: Date.now() + 5 * DAY,
    });
    expect((await me(recent)).status).toBe(200);
    expect((await sessionOfToken(fx.db, recent))?.idle_expires_at).toBeLessThan(
      Date.now() + 6 * DAY,
    );
    expect((await sessionOfToken(fx.db, recent))?.last_seen_at).toBeLessThan(Date.now() - MINUTE);

    const due = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      lastSeenAt: Date.now() - 6 * MINUTE,
      idleExpiresAt: Date.now() + 5 * DAY,
    });
    expect((await me(due)).status).toBe(200);
    const row = await sessionOfToken(fx.db, due);
    expect(row?.last_seen_at).toBeGreaterThan(Date.now() - MINUTE);
    expect(row?.idle_expires_at).toBeGreaterThan(Date.now() + 29 * DAY);
  });

  it('never slides past the absolute expiry', async () => {
    const account = await fx.account();
    const absolute = Date.now() + 2 * DAY;
    const token = await seedSession(fx.db, {
      personId: account.personId,
      role: 'student',
      lastSeenAt: Date.now() - 10 * MINUTE,
      absoluteExpiresAt: absolute,
    });
    await me(token);
    expect((await sessionOfToken(fx.db, token))?.idle_expires_at).toBe(absolute);
  });
});

describe('sessions of an account that holds the admin role (B5, T0.5b)', () => {
  it('are refused without the second factor, including a role granted after the session began', async () => {
    const account = await fx.account({ roles: ['student'] });
    const token = await fx.signIn(account);
    expect((await sessionOfToken(fx.db, token))?.mfa_at).toBeNull();
    expect((await me(token)).status).toBe(200);
    await fx.db.run(
      sql`INSERT INTO account_roles (person_id, role) VALUES (${account.personId}, 'admin')`,
    );
    expect((await me(token)).status).toBe(401);
    const direct = await fx.account({ roles: ['admin'] });
    const half = await seedSession(fx.db, {
      personId: direct.personId,
      role: 'admin',
      mfaAt: null,
    });
    expect((await me(half)).status).toBe(401);
    const complete = await seedSession(fx.db, { personId: direct.personId, role: 'admin' });
    expect((await me(complete)).status).toBe(200);
  });

  it('are refused without the second factor whatever the active role', async () => {
    const account = await fx.account({ roles: ['admin', 'teacher'] });
    const asTeacher = await seedSession(fx.db, {
      personId: account.personId,
      role: 'teacher',
      mfaAt: null,
    });
    expect((await me(asTeacher)).status).toBe(401);
  });

  describe('with the second factor complete', () => {
    const resolver = createSessionResolver({ db: sharedDb });
    const resolve = async (token: string) => resolver.resolve(token, Date.now());

    it('apply the 12-hour idle limit even when the stored expiry is longer', async () => {
      const admin = await seedAccount(sharedDb, { passwordHash: 'unused', roles: ['admin'] });
      const stale = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        lastSeenAt: Date.now() - 13 * HOUR,
        idleExpiresAt: Date.now() + 20 * DAY,
      });
      const fresh = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        lastSeenAt: Date.now() - 11 * HOUR,
        idleExpiresAt: Date.now() + 20 * DAY,
      });
      expect(await resolve(stale)).toBeNull();
      expect(await resolve(fresh)).toMatchObject({ personId: admin.personId, activeRole: 'admin' });
    });

    it('apply the 7-day absolute limit from the second factor, whatever was stored or rotated', async () => {
      const admin = await seedAccount(sharedDb, { passwordHash: 'unused', roles: ['admin'] });
      // Rotated an hour ago (a new created_at), but the second factor was eight days ago.
      const old = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        createdAt: Date.now() - HOUR,
        mfaAt: Date.now() - 8 * DAY,
        absoluteExpiresAt: Date.now() + 80 * DAY,
      });
      const young = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        createdAt: Date.now() - HOUR,
        mfaAt: Date.now() - 6 * DAY,
        absoluteExpiresAt: Date.now() + 80 * DAY,
      });
      expect(await resolve(old)).toBeNull();
      const principal = await resolve(young);
      const mfaAt = (await sessionOfToken(sharedDb, young))?.mfa_at ?? 0;
      expect(principal?.absoluteExpiresAt).toBe(mfaAt + 7 * DAY);
      expect(principal?.mfaAt).toBe(mfaAt);
    });

    it('keep a stored absolute expiry that is earlier than the second factor allows', async () => {
      const admin = await seedAccount(sharedDb, { passwordHash: 'unused', roles: ['admin'] });
      const absoluteExpiresAt = Date.now() + DAY;
      const token = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        absoluteExpiresAt,
      });
      expect((await resolve(token))?.absoluteExpiresAt).toBe(absoluteExpiresAt);
    });

    it('slide by the admin idle time, not the standard one', async () => {
      const admin = await seedAccount(sharedDb, { passwordHash: 'unused', roles: ['admin'] });
      const token = await seedSession(sharedDb, {
        personId: admin.personId,
        role: 'admin',
        lastSeenAt: Date.now() - 10 * MINUTE,
      });
      await resolve(token);
      const row = await sessionOfToken(sharedDb, token);
      expect(row?.idle_expires_at).toBeLessThanOrEqual(Date.now() + 12 * HOUR);
      expect(row?.idle_expires_at).toBeGreaterThan(Date.now() + 11 * HOUR);
    });
  });
});

describe('the resolver port', () => {
  const resolver = createSessionResolver({ db: sharedDb });

  it('resolves a live session to a principal, identified by the hash of its token', async () => {
    const account = await fx.account({ roles: ['parent'] });
    const token = await seedSession(fx.db, {
      personId: account.personId,
      role: 'parent',
      reauthAt: null,
    });
    expect(await resolver.resolve(token, Date.now())).toEqual({
      personId: account.personId,
      activeRole: 'parent',
      roles: ['parent'],
      mustChangePassword: false,
      sessionKey: await sha256Hex(token),
      absoluteExpiresAt: (await sessionOfToken(fx.db, token))?.absolute_expires_at,
      reauthAt: null,
      mfaAt: (await sessionOfToken(fx.db, token))?.mfa_at,
    });
  });

  it('returns null for a token that is unknown', async () => {
    expect(await resolver.resolve('D'.repeat(43), Date.now())).toBeNull();
  });
});

describe('the hash cap (S17, D-034)', () => {
  it('answers 503 with Retry-After while four logins are in flight, then recovers', async () => {
    const capped = createFixture({ ...TEST_ACCOUNTS, maxHashesInFlight: 4 });
    const accounts = await Promise.all(Array.from({ length: 5 }, () => capped.account()));
    let open: () => void = () => {};
    capped.spy.gate = new Promise<void>((resolve) => {
      open = resolve;
    });
    const inFlight = accounts
      .slice(0, 4)
      .map((account) => capped.login(account.loginCode, PASSWORD));
    for (let waited = 0; capped.spy.calls.verify < 4 && waited < 200; waited += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(capped.spy.calls.verify).toBe(4);

    const refused = await capped.login(accounts[4]?.loginCode ?? '', PASSWORD);
    expect(refused.status).toBe(503);
    expect(refused.headers.get('retry-after')).toBe('1');
    expect(await refused.json()).toMatchObject({ code: 'service_busy' });
    expect(capped.spy.calls.verify).toBe(4);
    // A busy answer is given before the throttle is charged, so it costs the user no attempt.
    expect(await capped.throttleRow(accounts[4]?.loginCode ?? '')).toBeNull();
    expect(
      capped.events().some((e) => e['event'] === 'auth.login_failed' && e['reason'] === 'busy'),
    ).toBe(true);

    open();
    capped.spy.gate = null;
    const finished = await Promise.all(inFlight);
    expect(finished.map((response) => response.status)).toEqual([200, 200, 200, 200]);
    expect(finished.every((response) => tokenFrom(response) !== null)).toBe(true);
    expect((await capped.login(accounts[4]?.loginCode ?? '', PASSWORD)).status).toBe(200);
  }, 30_000);
});
