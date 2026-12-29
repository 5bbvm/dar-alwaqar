import { describe, expect, it } from 'vitest';
import { sql } from '../../src/platform/db/sql.ts';
import { mfaGrantStatement } from './bootstrap.ts';
import {
  assertSeedOnly,
  buildSeedStatements,
  E2E_ACCOUNTS,
  localD1Args,
  localEnv,
  makeSeed,
  renderSeedSql,
} from './e2e-seed.ts';

const fakeHash = async (password: string) => `hash:${password}`;

describe('E2E_ACCOUNTS', () => {
  it('has distinct keys and synthetic names only (D-036)', () => {
    const keys = E2E_ACCOUNTS.map((seed) => seed.key);
    expect(new Set(keys).size).toBe(keys.length);
    for (const seed of E2E_ACCOUNTS) expect(seed.name).toMatch(/^حساب تجريبي \d+$/);
  });

  it('covers every role, a two-role account and a forced change', () => {
    const roles = new Set(E2E_ACCOUNTS.flatMap((seed) => seed.roles));
    expect([...roles].sort()).toEqual(['admin', 'parent', 'student', 'teacher']);
    expect(E2E_ACCOUNTS.some((seed) => seed.roles.length > 1)).toBe(true);
    expect(E2E_ACCOUNTS.filter((seed) => seed.mustChangePassword && !seed.mfaGrant)).toHaveLength(
      1,
    );
  });

  it('grants first enrolment to admins only, each with a password change owed (T0.7b)', () => {
    const granted = E2E_ACCOUNTS.filter((seed) => seed.mfaGrant);
    expect(granted.map((seed) => seed.key)).toEqual(['mfaA', 'mfaB', 'mfaC', 'mfaD']);
    for (const seed of granted) {
      expect(seed.roles).toContain('admin');
      expect(seed.mustChangePassword).toBe(true);
    }
    // The plain admin keeps no grant: its login is the mfa_grant_required case.
    expect(E2E_ACCOUNTS.find((seed) => seed.key === 'admin')?.mfaGrant).toBe(false);
  });
});

describe('makeSeed', () => {
  it('gives each account its own ID, login code and password, and hashes the password', async () => {
    const seed = await makeSeed(E2E_ACCOUNTS, fakeHash);
    const codes = seed.rows.map((row) => row.loginCode);
    expect(new Set(codes).size).toBe(codes.length);
    expect(new Set(seed.rows.map((row) => row.personId)).size).toBe(codes.length);
    for (const row of seed.rows) {
      const credential = seed.credentials[row.account.key];
      expect(credential?.loginCode).toBe(row.loginCode);
      expect(row.loginCode).toMatch(/^\d{8}$/);
      expect(row.passwordHash).toBe(`hash:${credential?.password}`);
    }
  });
});

describe('the seed SQL (plan S1)', () => {
  it('inserts the person, the account and each role, and nothing else', async () => {
    const seed = await makeSeed(
      E2E_ACCOUNTS.filter(
        (account) => account.key === 'parentTeacher' || account.key === 'forcedChange',
      ),
      fakeHash,
    );
    const text = renderSeedSql(buildSeedStatements(seed.rows, 1_000));
    const tables = [...text.matchAll(/INSERT INTO (\w+)/g)].map((match) => match[1]);
    expect(tables).toEqual([
      'people',
      'accounts',
      'account_roles',
      'account_roles',
      'people',
      'accounts',
      'account_roles',
    ]);
    expect(text).not.toMatch(/sessions|mfa_|audit_log|login_throttle/);
    expect(text).toContain("'حساب تجريبي 6', 'female'");
  });

  it('writes the grant for a granted admin, with the bootstrap statement itself', async () => {
    const seed = await makeSeed(
      E2E_ACCOUNTS.filter((account) => account.key === 'mfaA'),
      fakeHash,
    );
    const statements = buildSeedStatements(seed.rows, 1_000);
    const personId = seed.rows[0]?.personId ?? '';
    expect(statements.at(-1)).toEqual(mfaGrantStatement(personId, 1_000));
    const text = renderSeedSql(statements);
    expect([...text.matchAll(/INSERT INTO (\w+)/g)].map((match) => match[1])).toEqual([
      'people',
      'accounts',
      'account_roles',
      'mfa_state',
    ]);
    expect(text).not.toMatch(/mfa_totp|mfa_passkeys|mfa_codes|sessions/);
  });

  it.each([
    ['a session', sql`INSERT INTO sessions (id_hash) VALUES (${'x'})`],
    ['an MFA row', sql`INSERT INTO mfa_totp (person_id) VALUES (${'x'})`],
    [
      'an MFA state other than the grant',
      sql`INSERT INTO mfa_state (person_id, phase) VALUES (${'x'}, 'active')`,
    ],
    ['an audit entry', sql`INSERT INTO audit_log (action) VALUES (${'x'})`],
    ['an update', sql`UPDATE accounts SET must_change_password = 0`],
    ['a delete', sql`DELETE FROM people`],
    ['a second statement', sql`INSERT INTO people (id) VALUES (1); DELETE FROM sessions`],
  ])('refuses %s', (_, statement) => {
    expect(() => assertSeedOnly([statement])).toThrow('may only insert into');
    expect(() => renderSeedSql([statement])).toThrow('may only insert into');
  });
});

describe('localD1Args (plan R2)', () => {
  it('always targets the local database in the named folder', () => {
    expect(localD1Args('/tmp/run', ['d1', 'execute', 'DB', '--file', 'seed.sql'])).toEqual([
      'd1',
      'execute',
      'DB',
      '--file',
      'seed.sql',
      '--local',
      '--persist-to',
      '/tmp/run',
    ]);
  });

  it('refuses a missing folder or anything that reaches a remote database', () => {
    expect(() => localD1Args(' ', ['d1'])).toThrow('needs --persist-to');
    for (const flag of ['--remote', '--preview', '--env', '--env=production']) {
      expect(() => localD1Args('/tmp/run', ['d1', flag])).toThrow('only runs against the local');
    }
  });
});

describe('localEnv', () => {
  it('drops every Cloudflare account, token and environment setting, and keeps the rest', () => {
    expect(
      localEnv({
        PATH: '/bin',
        CLOUDFLARE_ENV: 'production',
        CLOUDFLARE_API_TOKEN: 'x',
        CLOUDFLARE_ACCOUNT_ID: 'y',
        cf_api_key: 'z',
        HOME: '/home',
      }),
    ).toEqual({ PATH: '/bin', HOME: '/home' });
  });
});
