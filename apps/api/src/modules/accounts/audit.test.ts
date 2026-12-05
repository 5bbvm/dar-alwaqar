// What the accounts operations write to the audit log (D-087, D-088): one entry in the same batch as
// the change, none for logins, logouts, re-authentications and failed logins, and a deduplicated
// failure-pattern entry. The entry's actor comes from the session, never from a request body.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHmac as appHmac } from '../../platform/crypto/digest.ts';
import type { Database } from '../../platform/db/database.ts';
import { sql } from '../../platform/db/sql.ts';
import {
  createFixture,
  PASSWORD,
  sessionsOf,
  sharedDb,
} from '../../testing/accounts-fixture.workerd.ts';
import { seedSession, send } from '../../testing/harness.ts';

const NEW_PASSWORD = 'bright lantern garden';
const WRONG = 'definitely not the password';
const HOUR = 3_600_000;

const Entry = z.object({
  action: z.string(),
  actor_id: z.string().nullable(),
  subject_id: z.string(),
  subject_type: z.string(),
  request_id: z.string(),
  details: z.string(),
});

const entriesOf = (personId: string) =>
  sharedDb.all(
    sql`SELECT action, actor_id, subject_id, subject_type, request_id, details
        FROM audit_log WHERE subject_id = ${personId} ORDER BY id`,
    Entry,
  );

/** A database whose commits are changed by `before` (to interfere) and `extra` (to force a failure). */
function interfering(options: {
  readonly before?: (statements: number) => Promise<void>;
  readonly extra?: () => ReturnType<typeof sql>;
}): Database {
  return {
    ...sharedDb,
    commit: async (statements) => {
      await options.before?.(statements.length);
      const extra = options.extra?.();
      return sharedDb.commit(extra === undefined ? statements : [...statements, extra]);
    },
  };
}

const fx = createFixture();

describe('account.password_changed', () => {
  it('writes one entry in the same batch: the person is actor and subject, details are enums and flags', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const response = await send(fx.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token,
    });
    expect(response.status).toBe(200);
    const entries = await entriesOf(account.personId);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      action: 'account.password_changed',
      actor_id: account.personId,
      subject_id: account.personId,
      subject_type: 'person',
      details: '{"wasForced":false}',
    });
    // The entry carries the request's trace ID, the same one the log line carries.
    const rotated = fx
      .events()
      .find(
        (event) =>
          event['event'] === 'auth.session_rotated' &&
          event['cause'] === 'password_change' &&
          event['personId'] === account.personId,
      );
    expect(entries[0]?.request_id).toBe(rotated?.['requestId']);
  });

  it('records that the first-login change was forced', async () => {
    const account = await fx.account({ mustChangePassword: true });
    const token = await fx.signIn(account);
    await send(fx.app, '/api/auth/password', { body: { newPassword: NEW_PASSWORD }, token });
    expect((await entriesOf(account.personId)).map((entry) => entry.details)).toEqual([
      '{"wasForced":true}',
    ]);
  });

  it('writes no entry when the change is refused or does not apply', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    // A weak password, and a stale re-authentication.
    expect(
      (await send(fx.app, '/api/auth/password', { body: { newPassword: '12345678' }, token }))
        .status,
    ).toBe(422);
    const stale = await seedStale(account.personId);
    expect(
      (
        await send(fx.app, '/api/auth/password', {
          body: { newPassword: NEW_PASSWORD },
          token: stale,
        })
      ).status,
    ).toBe(403);
    // The account is disabled while the new password is being hashed: the guarded insert changes
    // nothing, so the audit entry's condition fails and nothing is written.
    fx.spy.beforeHash = async () => {
      await sharedDb.run(
        sql`UPDATE accounts SET status = 'disabled' WHERE person_id = ${account.personId}`,
      );
    };
    try {
      expect(
        (await send(fx.app, '/api/auth/password', { body: { newPassword: NEW_PASSWORD }, token }))
          .status,
      ).toBe(401);
    } finally {
      fx.spy.beforeHash = null;
    }
    expect(await entriesOf(account.personId)).toEqual([]);
  });

  it('commits the change and its entry together: a failure in the batch leaves neither', async () => {
    const failing = createFixture(undefined, [], {
      appDb: interfering({ extra: () => sql`INSERT INTO accounts (person_id) VALUES (NULL)` }),
    });
    const account = await fx.account();
    const token = await fx.signIn(account);
    const before = await passwordHashOf(account.personId);
    const response = await send(failing.app, '/api/auth/password', {
      body: { newPassword: NEW_PASSWORD },
      token,
    });
    expect(response.status).toBe(500);
    expect(await passwordHashOf(account.personId)).toBe(before);
    expect(await sessionsOf(sharedDb, account.personId)).toHaveLength(1);
    expect(await entriesOf(account.personId)).toEqual([]);
  });
});

describe('session.role_switched', () => {
  it('writes one entry with the roles it moved between, actor from the session', async () => {
    const account = await fx.account({ roles: ['teacher', 'parent'] });
    const token = await fx.signIn(account);
    const response = await send(fx.app, '/api/auth/role', { body: { role: 'parent' }, token });
    expect(response.status).toBe(200);
    expect(await entriesOf(account.personId)).toMatchObject([
      {
        action: 'session.role_switched',
        actor_id: account.personId,
        subject_id: account.personId,
        details: '{"from":"teacher","to":"parent"}',
      },
    ]);
  });

  it('writes no entry when the role is refused, and none when a logout lands first', async () => {
    const account = await fx.account({ roles: ['teacher', 'parent'] });
    const token = await fx.signIn(account);
    expect(
      (await send(fx.app, '/api/auth/role', { body: { role: 'student' }, token })).status,
    ).toBe(403);
    const racing = createFixture(undefined, [], {
      appDb: interfering({
        before: async () => {
          await send(fx.app, '/api/auth/logout', { method: 'POST', token });
        },
      }),
    });
    const response = await send(racing.app, '/api/auth/role', { body: { role: 'parent' }, token });
    expect(response.status).toBe(401);
    expect(await entriesOf(account.personId)).toEqual([]);
    expect(await sessionsOf(sharedDb, account.personId)).toEqual([]);
  });
});

describe('operations that are not audited', () => {
  it('writes nothing for login, failed login, reauth and logout (typed logs only)', async () => {
    const account = await fx.account();
    await fx.login(account.loginCode, WRONG);
    const token = await fx.signIn(account);
    expect(
      (await send(fx.app, '/api/auth/reauth', { body: { password: PASSWORD }, token })).status,
    ).toBe(200);
    await send(fx.app, '/api/auth/logout', { method: 'POST', token });
    expect(await entriesOf(account.personId)).toEqual([]);
  });
});

describe('account.failure_pattern (R8)', () => {
  const hmacOf = (code: string) => appHmac(fx.config.authThrottleKey)(code);

  async function seedWindow(code: string, failures: number, startedAgo: number): Promise<number> {
    const started = Date.now() - startedAgo;
    await sharedDb.run(
      sql`INSERT OR REPLACE INTO login_throttle (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${await hmacOf(code)}, 3, 0, ${started}, ${failures}, NULL, ${Date.now()})`,
    );
    return started;
  }

  async function reopenAlert(code: string): Promise<void> {
    await sharedDb.run(
      sql`UPDATE login_throttle SET alerted_at = NULL, window_failures = 19, delay_until = 0
          WHERE code_hmac = ${await hmacOf(code)}`,
    );
  }

  it('records one entry per person per 24 hours from login, with the window counters, no actor', async () => {
    const account = await fx.account();
    const started = await seedWindow(account.loginCode, 19, HOUR);
    await fx.login(account.loginCode, WRONG);
    const [entry, ...rest] = await entriesOf(account.personId);
    expect(rest).toEqual([]);
    expect(entry).toMatchObject({
      action: 'account.failure_pattern',
      actor_id: null,
      subject_id: account.personId,
      subject_type: 'person',
    });
    expect(JSON.parse(entry?.details ?? '{}')).toEqual({
      windowFailures: 20,
      windowStartedAt: started,
    });
    // The alert fires again (the throttle row is reopened) but the entry is deduplicated.
    await reopenAlert(account.loginCode);
    await fx.login(account.loginCode, WRONG);
    expect(await entriesOf(account.personId)).toHaveLength(1);
  });

  it('still answers 401 when the entry cannot be written, and logs the failure', async () => {
    const failing = createFixture(undefined, [], {
      appDb: {
        ...sharedDb,
        commit: async (statements) => {
          if (statements.some((statement) => statement.text.includes('INSERT INTO audit_log'))) {
            throw new Error('D1 is unavailable (simulated).');
          }
          return sharedDb.commit(statements);
        },
      },
    });
    const account = await fx.account();
    // The failing fixture has its own throttle key: seed its window under that key.
    await sharedDb.run(
      sql`INSERT OR REPLACE INTO login_throttle (code_hmac, consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at)
          VALUES (${await appHmac(failing.config.authThrottleKey)(account.loginCode)}, 3, 0, ${Date.now() - HOUR}, 19, NULL, ${Date.now()})`,
    );
    const response = await send(failing.app, '/api/auth/login', {
      body: { code: account.loginCode, password: WRONG },
    });
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ code: 'invalid_credentials' });
    expect(await entriesOf(account.personId)).toEqual([]);
    expect(failing.events()).toContainEqual(
      expect.objectContaining({
        event: 'audit.write_failed',
        action: 'account.failure_pattern',
        personId: account.personId,
      }),
    );
  });

  it('records the same entry from re-authentication', async () => {
    const account = await fx.account();
    const token = await fx.signIn(account);
    const started = await seedWindow(account.loginCode, 19, HOUR);
    const response = await send(fx.app, '/api/auth/reauth', { body: { password: WRONG }, token });
    expect(response.status).toBe(401);
    const entries = await entriesOf(account.personId);
    expect(entries).toHaveLength(1);
    expect(JSON.parse(entries[0]?.details ?? '{}')).toEqual({
      windowFailures: 20,
      windowStartedAt: started,
    });
    await reopenAlert(account.loginCode);
    await send(fx.app, '/api/auth/reauth', { body: { password: WRONG }, token });
    expect(await entriesOf(account.personId)).toHaveLength(1);
  });

  it('writes no entry for a code that has no account, so a probe leaves nothing to find', async () => {
    const count = () =>
      sharedDb.first(
        sql`SELECT count(*) AS n FROM audit_log WHERE action = 'account.failure_pattern'`,
        z.object({ n: z.number() }),
      );
    const before = await count();
    const unknown = '90000042';
    await seedWindow(unknown, 19, HOUR);
    await fx.login(unknown, WRONG);
    expect(
      (
        await sharedDb.first(
          sql`SELECT alerted_at AS a FROM login_throttle WHERE code_hmac = ${await hmacOf(unknown)}`,
          z.object({ a: z.number().nullable() }),
        )
      )?.a,
    ).not.toBeNull();
    expect(await count()).toEqual(before);
  });
});

async function seedStale(personId: string): Promise<string> {
  return seedSession(sharedDb, { personId, role: 'student', reauthAt: Date.now() - HOUR });
}

async function passwordHashOf(personId: string): Promise<string | undefined> {
  return (
    await sharedDb.first(
      sql`SELECT password_hash AS h FROM accounts WHERE person_id = ${personId}`,
      z.object({ h: z.string() }),
    )
  )?.h;
}
