import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { createPasswordHasher } from '../../src/platform/crypto/password-hasher.ts';
import { sql } from '../../src/platform/db/sql.ts';
import {
  bootstrapAdmin,
  buildBootstrapStatements,
  firstValue,
  generateTemporaryPassword,
  parseGender,
  renderBootstrapSql,
  renderLiteral,
  renderStatement,
  validateName,
} from './bootstrap.ts';

// Quotes, a statement terminator and a comment marker: it must round-trip as plain text.
const HOSTILE_NAME = "Test O'Admin'); DROP TABLE accounts; -- end";

describe('validateName', () => {
  it('trims and accepts Arabic and Latin names', () => {
    expect(validateName('  Test Admin  ')).toBe('Test Admin');
    expect(validateName('اسم تجريبي')).toBe('اسم تجريبي');
  });
  it('refuses empty, too long, control and format characters, and lone surrogates', () => {
    for (const bad of ['', '   ', 'x'.repeat(101), 'a\nb', 'a\u0000b', 'a‮b', 'a\ud800']) {
      expect(() => validateName(bad), JSON.stringify(bad)).toThrow();
    }
  });
});

describe('parseGender', () => {
  it('accepts the two values in any case and refuses the rest', () => {
    expect(parseGender(' Male ')).toBe('male');
    expect(parseGender('FEMALE')).toBe('female');
    expect(() => parseGender('x')).toThrow('male');
  });
});

describe('generateTemporaryPassword', () => {
  it('is 16 characters without look-alikes and differs each time', () => {
    const a = generateTemporaryPassword();
    expect(a).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
    expect(generateTemporaryPassword()).not.toBe(a);
  });
});

describe('renderLiteral and renderStatement', () => {
  it('doubles quotes so a hostile name stays one string literal', () => {
    expect(renderLiteral("x'); DROP TABLE people; --")).toBe("'x''); DROP TABLE people; --'");
    expect(renderLiteral(null)).toBe('NULL');
    expect(renderLiteral(42)).toBe('42');
  });
  it('refuses control characters, fractions and non-text values', () => {
    expect(() => renderLiteral('a\nb')).toThrow('control');
    expect(() => renderLiteral(1.5)).toThrow('integers');
    expect(() => renderLiteral(new ArrayBuffer(1))).toThrow('Only text');
  });
  it('fills placeholders in order', () => {
    expect(renderStatement(sql`SELECT ${'a'}, ${2}`)).toBe("SELECT 'a', 2;");
  });
});

describe('buildBootstrapStatements', () => {
  const input = {
    personId: 'a'.repeat(32),
    name: "O'Hostile'); DROP TABLE accounts; --",
    gender: 'female' as const,
    loginCode: '12345678',
    passwordHash: '$argon2id$synthetic',
    now: 1,
  };
  it('guards every insert with "no admin exists", and binds every value', () => {
    const statements = buildBootstrapStatements(input);
    expect(statements).toHaveLength(3);
    for (const statement of statements) {
      expect(statement.text).toContain(
        "NOT EXISTS (SELECT 1 FROM account_roles WHERE role = 'admin')",
      );
      expect(statement.text).not.toContain('Hostile');
    }
    // The same "login code never issued" guard sits on the person insert, so no orphan person is left.
    for (const statement of statements) expect(statement.text).toContain('retired_login_codes');
    expect(renderBootstrapSql(input)).toContain("'O''Hostile''); DROP TABLE accounts; --'");
  });
});

describe('firstValue', () => {
  it('reads the first column of the first row after any log preamble', () => {
    expect(firstValue('log line\n[{"results":[{"n":3}],"success":true}]')).toBe(3);
    expect(firstValue('[{"results":[],"success":true}]')).toBeUndefined();
  });
});

describe('bootstrapAdmin against a local database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dar-alwaqar-bootstrap-test-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('creates one admin, prints credentials once, and is a no-op the second time', async () => {
    cpSync(join(import.meta.dirname, '..', '..', 'migrations'), join(dir, 'migrations'), {
      recursive: true,
    });
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'bootstrap-test',
        compatibility_date: '2026-11-27',
        send_metrics: false,
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'bootstrap',
            database_id: '00000000-0000-0000-0000-000000000000',
            migrations_dir: 'migrations',
          },
        ],
      }),
    );
    const state = join(dir, 'state');
    const wranglerBin = join(
      dirname(createRequire(import.meta.url).resolve('wrangler')),
      '..',
      'bin',
      'wrangler.js',
    );
    execFileSync(
      process.execPath,
      [wranglerBin, 'd1', 'migrations', 'apply', 'DB', '--local', '--persist-to', state],
      {
        cwd: dir,
        stdio: 'ignore',
        env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
      },
    );

    const { default: init } = await import('@phi-ag/argon2/node');
    const argon2 = await init();
    const request = {
      cwd: dir,
      persistTo: state,
      name: HOSTILE_NAME,
      gender: 'male' as const,
      makeHasher: async () => createPasswordHasher(() => argon2),
    };
    const first = await bootstrapAdmin(request);
    expect(first.created).toBe(true);
    if (!first.created) return;
    expect(first.loginCode).toMatch(/^[0-9]{8}$/);
    expect(first.password).toHaveLength(16);

    const second = await bootstrapAdmin(request);
    expect(second).toEqual({ created: false });

    const query = (command: string): unknown =>
      firstValue(
        execFileSync(
          process.execPath,
          [
            wranglerBin,
            'd1',
            'execute',
            'DB',
            '--local',
            '--persist-to',
            state,
            '--json',
            '--command',
            command,
          ],
          {
            cwd: dir,
            encoding: 'utf8',
            env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
          },
        ),
      );
    expect(query("SELECT count(*) AS n FROM account_roles WHERE role = 'admin'")).toBe(1);
    expect(query('SELECT count(*) AS n FROM people')).toBe(1);
    expect(query('SELECT full_name FROM people')).toBe(HOSTILE_NAME);
    expect(query('SELECT must_change_password FROM accounts')).toBe(1);
    // The stored hash verifies against the printed password, and the password is not stored in the clear.
    const stored = String(query('SELECT password_hash FROM accounts'));
    expect(stored).not.toContain(first.password);
    expect(await createPasswordHasher(() => argon2).verify(stored, first.password)).toBe(true);
  }, 120_000);
});
