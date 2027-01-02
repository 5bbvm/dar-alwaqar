// The per-account throttle (D-075): charged atomically before any hashing (B1), a doubling delay
// with no hard lock, decay after a day, and the failure-pattern alert.

import { beforeEach, describe, expect, it } from 'vitest';
import { createHmac } from '../../../platform/crypto/digest.ts';
import { sql } from '../../../platform/db/sql.ts';
import { NO_PUSH } from '../../../platform/push/transport.ts';
import {
  createFixture,
  PASSWORD,
  TEST_ACCOUNTS,
} from '../../../testing/accounts-fixture.workerd.ts';
import { NO_DB_DEPS } from '../../../testing/deps.ts';
import { createAccountsContext } from './context.ts';
import { chargeAttempt, remainingDelay } from './throttle.ts';

const fx = createFixture();
const WRONG = 'definitely not the password';
const HOUR = 3_600_000;

beforeEach(() => {
  fx.spy.calls.hash = 0;
  fx.spy.calls.verify = 0;
  fx.spy.calls.derive = 0;
  fx.lines.length = 0;
});

describe('login throttle', () => {
  it('lets exactly five of ten concurrent wrong attempts reach the hash, and answers the rest 429 (B1)', async () => {
    const account = await fx.account();
    const responses = await Promise.all(
      Array.from({ length: 10 }, () => fx.login(account.loginCode, WRONG)),
    );
    const statuses = responses.map((response) => response.status);
    expect(statuses.filter((status) => status === 401)).toHaveLength(5);
    expect(statuses.filter((status) => status === 429)).toHaveLength(5);
    expect(fx.spy.calls.verify).toBe(5);
    for (const response of responses.filter((r) => r.status === 429)) {
      const retryAfter = Number(response.headers.get('retry-after'));
      expect(retryAfter).toBeGreaterThanOrEqual(1);
      expect(retryAfter).toBeLessThanOrEqual(60);
    }
    expect((await fx.throttleRow(account.loginCode))?.consecutive_failures).toBe(5);
  });

  it('follows the schedule: none for five attempts, then 1, 2, 4, 8 and 15 minutes, capped', async () => {
    const account = await fx.account();
    const expected = [0, 0, 0, 0, 60_000, 120_000, 240_000, 480_000, 900_000, 900_000, 900_000];
    for (const [index, delay] of expected.entries()) {
      await fx.clearDelay(account.loginCode);
      expect((await fx.login(account.loginCode, WRONG)).status).toBe(401);
      const row = await fx.throttleRow(account.loginCode);
      expect(row?.consecutive_failures).toBe(index + 1);
      expect(Math.max(0, (row?.delay_until ?? 0) - (row?.updated_at ?? 0))).toBe(delay);
    }
  }, 30_000);

  it('refuses inside the delay without hashing, even for the right password, then lets it in after', async () => {
    const account = await fx.account();
    for (let attempt = 0; attempt < 5; attempt += 1) await fx.login(account.loginCode, WRONG);
    fx.spy.calls.verify = 0;
    const blocked = await fx.login(account.loginCode, PASSWORD);
    expect(blocked.status).toBe(429);
    expect(blocked.headers.get('retry-after')).toBe('60');
    expect(fx.spy.calls.verify).toBe(0);
    expect(
      fx.events().some((e) => e['event'] === 'auth.login_failed' && e['reason'] === 'throttled'),
    ).toBe(true);

    await fx.clearDelay(account.loginCode);
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(200);
    const row = await fx.throttleRow(account.loginCode);
    expect(row?.consecutive_failures).toBe(0);
    expect(row?.delay_until).toBe(0);
  });

  it('never locks an account for good: 100 failures still allow the right password after the delay', async () => {
    const account = await fx.account();
    for (let attempt = 0; attempt < 100; attempt += 1) {
      await fx.clearDelay(account.loginCode);
      expect((await fx.login(account.loginCode, WRONG)).status).toBe(401);
    }
    expect((await fx.throttleRow(account.loginCode))?.consecutive_failures).toBe(100);
    await fx.clearDelay(account.loginCode);
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(200);
  }, 60_000);

  it('starts again after 24 hours without a failure, so occasional typos never build up', async () => {
    const account = await fx.account();
    const context = createAccountsContext(
      {
        config: fx.config,
        db: fx.db,
        passwordHasher: fx.spy,
        loginIpLimiter: fx.limiter,
        backups: NO_DB_DEPS.backups,
        reportIpLimiter: NO_DB_DEPS.reportIpLimiter,
        errors: NO_DB_DEPS.errors,
        push: NO_PUSH,
      },
      TEST_ACCOUNTS,
    );
    const hmac = await createHmac(fx.config.authThrottleKey)(account.loginCode);
    const old = Date.now() - 25 * HOUR;
    await fx.db.run(
      sql`INSERT INTO login_throttle (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${hmac}, 8, 0, ${old}, 8, NULL, ${old})`,
    );
    expect((await fx.login(account.loginCode, WRONG)).status).toBe(401);
    const row = await fx.throttleRow(account.loginCode);
    expect(row?.consecutive_failures).toBe(1);
    expect(row?.window_failures).toBe(1);
    expect(row?.delay_until ?? 0).toBeLessThanOrEqual(row?.updated_at ?? 0);
    expect(await remainingDelay(context, account.loginCode, Date.now())).toBeNull();
  });

  it('throttles an unknown login code exactly like a real one, with one hash per allowed attempt', async () => {
    const code = '90000042';
    const statuses: number[] = [];
    for (let attempt = 0; attempt < 7; attempt += 1) {
      statuses.push((await fx.login(code, WRONG)).status);
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 429, 429]);
    expect(fx.spy.calls.verify).toBe(5);
  });

  it('keeps one account’s delay from touching another’s', async () => {
    const [a, b] = [await fx.account(), await fx.account()];
    for (let attempt = 0; attempt < 6; attempt += 1) await fx.login(a.loginCode, WRONG);
    expect((await fx.login(b.loginCode, PASSWORD)).status).toBe(200);
  });
});

describe('failure-pattern alert (D-075, T2 threshold)', () => {
  async function seedWindow(
    code: string,
    windowFailures: number,
    windowStartedAgo: number,
  ): Promise<void> {
    const hmac = await createHmac(fx.config.authThrottleKey)(code);
    const started = Date.now() - windowStartedAgo;
    await fx.db.run(
      sql`INSERT OR REPLACE INTO login_throttle (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${hmac}, 3, 0, ${started}, ${windowFailures}, NULL, ${Date.now()})`,
    );
  }
  const patterns = (): Record<string, unknown>[] =>
    fx.events().filter((event) => event['event'] === 'auth.failure_pattern');

  it('logs once per window when an existing account reaches 20 failures, and not again', async () => {
    const account = await fx.account();
    await seedWindow(account.loginCode, 18, HOUR);
    await fx.login(account.loginCode, WRONG);
    expect(patterns()).toEqual([]);
    await fx.clearDelay(account.loginCode);
    await fx.login(account.loginCode, WRONG);
    expect(patterns()).toHaveLength(1);
    expect(patterns()[0]).toMatchObject({ level: 'warn', personId: account.personId });
    expect(JSON.stringify(patterns()[0])).not.toContain(account.loginCode);
    expect((await fx.throttleRow(account.loginCode))?.alerted_at).not.toBeNull();
    await fx.clearDelay(account.loginCode);
    await fx.login(account.loginCode, WRONG);
    expect(patterns()).toHaveLength(1);
  });

  it('records but never logs an alert for a code that has no account', async () => {
    const code = '90000077';
    await seedWindow(code, 19, HOUR);
    await fx.login(code, WRONG);
    expect(patterns()).toEqual([]);
    expect((await fx.throttleRow(code))?.alerted_at).not.toBeNull();
  });

  it('rolls the window after a day, clearing the alert', async () => {
    const account = await fx.account();
    await seedWindow(account.loginCode, 19, 25 * HOUR);
    await fx.login(account.loginCode, WRONG);
    const row = await fx.throttleRow(account.loginCode);
    expect(row?.window_failures).toBe(1);
    expect(row?.alerted_at).toBeNull();
    expect(patterns()).toEqual([]);
  });

  it('does not let a good attempt 20 suppress the alert: later failures still raise it', async () => {
    const account = await fx.account();
    await seedWindow(account.loginCode, 19, HOUR);
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(200);
    expect(patterns()).toEqual([]);
    expect((await fx.throttleRow(account.loginCode))?.alerted_at).toBeNull();
    await fx.login(account.loginCode, WRONG);
    expect(patterns()).toHaveLength(1);
  });

  it('keeps the evidence after a good login, undoing only that attempt’s charge', async () => {
    const account = await fx.account();
    await seedWindow(account.loginCode, 19, HOUR);
    await fx.login(account.loginCode, WRONG);
    await fx.clearDelay(account.loginCode);
    expect((await fx.login(account.loginCode, PASSWORD)).status).toBe(200);
    const row = await fx.throttleRow(account.loginCode);
    expect(row?.alerted_at).not.toBeNull();
    expect(row?.window_failures).toBe(20);
    expect(row?.consecutive_failures).toBe(0);
  });
});

describe('chargeAttempt and remainingDelay', () => {
  it('reports a delay in whole seconds, at least one, and none once it has passed', async () => {
    const account = await fx.account();
    const context = createAccountsContext(
      {
        config: fx.config,
        db: fx.db,
        passwordHasher: fx.spy,
        loginIpLimiter: fx.limiter,
        backups: NO_DB_DEPS.backups,
        reportIpLimiter: NO_DB_DEPS.reportIpLimiter,
        errors: NO_DB_DEPS.errors,
        push: NO_PUSH,
      },
      TEST_ACCOUNTS,
    );
    const now = Date.now();
    for (let attempt = 0; attempt < 5; attempt += 1) {
      expect((await chargeAttempt(context, account.loginCode, now)).kind).toBe('charged');
    }
    const delayed = await chargeAttempt(context, account.loginCode, now);
    expect(delayed).toEqual({ kind: 'delayed', retryAfterSeconds: 60 });
    expect(await remainingDelay(context, account.loginCode, now)).toBe(60);
    expect(await remainingDelay(context, account.loginCode, now + 59_500)).toBe(1);
    expect(await remainingDelay(context, account.loginCode, now + 60_000)).toBeNull();
    expect(await remainingDelay(context, '90000099', now)).toBeNull();
  });
});
