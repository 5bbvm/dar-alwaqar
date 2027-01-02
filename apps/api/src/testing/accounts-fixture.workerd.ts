// A ready app for the accounts tests: real Argon2 with a call counter, a controllable per-IP limiter,
// captured log lines, and read helpers over the throttle and session tables. It is `.workerd.ts`
// because it builds the real hasher from the wasm module.

import { env } from 'cloudflare:workers';
import { z } from 'zod';
import { createApp } from '../app.ts';
import type { AccountsOptions } from '../modules/accounts/index.ts';
import { createAccountsModule } from '../modules/accounts/index.ts';
import { createRoleUse } from '../modules/enrollment/index.ts';
import { createSecondFactorGate } from '../modules/mfa/index.ts';
import type { AppConfig } from '../platform/config/schema.ts';
import { createHmac, sha256Hex } from '../platform/crypto/digest.ts';
import { requireD1 } from '../platform/db/binding.ts';
import { createDatabase, type Database } from '../platform/db/database.ts';
import { sql } from '../platform/db/sql.ts';
import type { ApiApp, ApiModule } from '../platform/http/types.ts';
import { NO_ERROR_COUNTER } from '../platform/observability/error-counter.ts';
import { NO_PUSH, type PushTransport } from '../platform/push/transport.ts';
import { requireRateLimiter } from '../platform/ratelimit/binding.ts';
import { requireObjectReader } from '../platform/storage/binding.ts';
import { testConfig } from './deps.ts';
import { type SeededAccount, type SeedOptions, seedAccount, send, tokenFrom } from './harness.ts';
import { realHasher, type SpyHasher, spyHasher } from './wasm-hasher.workerd.ts';

/** The password every seeded account has, unless a test says otherwise. No digits, no names. */
export const PASSWORD = 'quiet river stones';

export const sharedDb: Database = createDatabase(requireD1(env, 'DB'));

/** One hash for the file: the cost is real, so it is computed once. */
export const PASSWORD_HASH: string = await realHasher.hash(PASSWORD);

export interface FakeLimiter {
  denied: boolean;
  readonly keys: string[];
  limit(options: { readonly key: string }): Promise<{ readonly success: boolean }>;
}

export function fakeLimiter(): FakeLimiter {
  const limiter: FakeLimiter = {
    denied: false,
    keys: [],
    async limit({ key }) {
      limiter.keys.push(key);
      return { success: !limiter.denied };
    },
  };
  return limiter;
}

const ThrottleRow = z.object({
  consecutive_failures: z.number(),
  delay_until: z.number(),
  window_started_at: z.number(),
  window_failures: z.number(),
  alerted_at: z.number().nullable(),
  updated_at: z.number(),
});
export type ThrottleRowData = z.infer<typeof ThrottleRow>;

export interface Fixture {
  readonly app: ApiApp;
  readonly db: Database;
  readonly config: AppConfig;
  readonly spy: SpyHasher;
  readonly limiter: FakeLimiter;
  /** Every log line written so far. */
  readonly lines: string[];
  account(options?: Partial<SeedOptions>): Promise<SeededAccount>;
  login(code: string, password: string, headers?: Record<string, string>): Promise<Response>;
  /** Signs in and returns the session token. */
  signIn(account: SeededAccount, password?: string): Promise<string>;
  throttleRow(code: string): Promise<ThrottleRowData | null>;
  /** Lifts the account's delay without touching its counters (to test the next step of the schedule). */
  clearDelay(code: string): Promise<void>;
  /** The logged events, parsed. */
  events(): Record<string, unknown>[];
}

export interface FixtureOptions {
  /** The database the app uses (for example a recording wrapper). Seeding and reads use the real one. */
  readonly appDb?: Database;
  /** Configuration overrides (for example a rotated keyring). */
  readonly config?: Partial<AppConfig>;
  readonly push?: PushTransport;
}

/** Accounts as the Worker builds it, with test limits: the real second-factor gate. */
export const TEST_ACCOUNTS: AccountsOptions = {
  maxHashesInFlight: 16,
  secondFactor: createSecondFactorGate,
  roleUse: createRoleUse,
};

export function createFixture(
  accounts: AccountsOptions = TEST_ACCOUNTS,
  extraModules: readonly ApiModule[] = [],
  options: FixtureOptions = {},
): Fixture {
  const config = testConfig(options.config);
  const spy = spyHasher();
  const limiter = fakeLimiter();
  const lines: string[] = [];
  const app = createApp(
    {
      config,
      db: options.appDb ?? sharedDb,
      passwordHasher: spy,
      loginIpLimiter: limiter,
      backups: requireObjectReader(env, 'BACKUPS'),
      reportIpLimiter: requireRateLimiter(env, 'REPORT_IP_LIMITER'),
      errors: NO_ERROR_COUNTER,
      push: options.push ?? NO_PUSH,
    },
    {
      logSink: (_level, line) => lines.push(line),
      moduleOverrides: { accounts: createAccountsModule(accounts) },
      extraModules,
    },
  );
  const hmac = createHmac(config.authThrottleKey);
  const fixture: Fixture = {
    app,
    db: sharedDb,
    config,
    spy,
    limiter,
    lines,
    account: (options = {}) => seedAccount(sharedDb, { passwordHash: PASSWORD_HASH, ...options }),
    login: (code, password, headers) =>
      send(app, '/api/auth/login', { body: { code, password }, ...(headers ? { headers } : {}) }),
    async signIn(account, password = PASSWORD) {
      const response = await fixture.login(account.loginCode, password);
      const token = tokenFrom(response);
      if (response.status !== 200 || token === null) throw new Error('sign-in failed in a fixture');
      return token;
    },
    async throttleRow(code) {
      return sharedDb.first(
        sql`SELECT consecutive_failures, delay_until, window_started_at, window_failures, alerted_at, updated_at
            FROM login_throttle WHERE code_hmac = ${await hmac(code)}`,
        ThrottleRow,
      );
    },
    async clearDelay(code) {
      await sharedDb.run(
        sql`UPDATE login_throttle SET delay_until = 0 WHERE code_hmac = ${await hmac(code)}`,
      );
    },
    events: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
  return fixture;
}

const SessionRow = z.object({
  id_hash: z.string(),
  person_id: z.string(),
  active_role: z.string(),
  created_at: z.number(),
  last_seen_at: z.number(),
  idle_expires_at: z.number(),
  absolute_expires_at: z.number(),
  reauth_at: z.number().nullable(),
  mfa_at: z.number().nullable(),
});
export type SessionRowData = z.infer<typeof SessionRow>;

/** Every session row of a person, as stored. */
export function sessionsOf(db: Database, personId: string): Promise<SessionRowData[]> {
  return db.all(
    sql`SELECT id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at,
               absolute_expires_at, reauth_at, mfa_at FROM sessions WHERE person_id = ${personId}`,
    SessionRow,
  );
}

/** The session row a token identifies, or null. */
export async function sessionOfToken(db: Database, token: string): Promise<SessionRowData | null> {
  return db.first(
    sql`SELECT id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at,
               absolute_expires_at, reauth_at, mfa_at FROM sessions WHERE id_hash = ${await sha256Hex(token)}`,
    SessionRow,
  );
}
