import { execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../../src/modules/audit/model/actions.ts';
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
import { localDb } from './maintenance-db.ts';
import { isBlocklistData } from './migrations.ts';

// Quotes, a statement terminator and a comment marker: it must round-trip as plain text.
const HOSTILE_NAME = "Test O'Admin'); DROP TABLE accounts; -- end";

describe('validateName', () => {
  it('trims and accepts Arabic and Latin names', () => {
    expect(validateName('  Test Admin  ')).toBe('Test Admin');
    expect(validateName('اسم تجريبي')).toBe('اسم تجريبي');
  });
  it('refuses empty, too long, control and format characters, and lone surrogates', () => {
    for (const bad of ['', '   ', 'x'.repeat(101), 'a\nb', 'a\u0000b', 'a\u202eb', 'a\ud800']) {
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
    requestId: 'b'.repeat(32),
  };
  it('guards the three creating inserts with "no admin exists", and binds every value', () => {
    const statements = buildBootstrapStatements(input);
    expect(statements).toHaveLength(5);
    for (const statement of statements.slice(0, 3)) {
      expect(statement.text).toContain(
        "NOT EXISTS (SELECT 1 FROM account_roles WHERE role = 'admin')",
      );
    }
    for (const statement of statements) expect(statement.text).not.toContain('Hostile');
    // The same "login code never issued" guard sits on the person insert, so no orphan person is left.
    for (const statement of statements.slice(0, 3)) {
      expect(statement.text).toContain('retired_login_codes');
    }
    // The audit entry is guarded by the role and by "no creation entry for this person yet".
    const audit = statements[3]?.text ?? '';
    expect(audit).toContain('INSERT INTO audit_log');
    expect(audit).toContain('account.created');
    expect(audit).toContain('NOT EXISTS (SELECT 1 FROM audit_log');
    expect(audit).toContain("role = 'admin'");
    expect(renderBootstrapSql(input)).toContain("'O''Hostile''); DROP TABLE accounts; --'");
    // The MFA grant (R5 S1): only for this admin, only with the forced password change, only once.
    const grant = statements[4]?.text ?? '';
    expect(grant).toContain('INSERT INTO mfa_state');
    expect(grant).toContain("'awaiting_first_enrolment'");
    expect(grant).toContain('must_change_password = 1');
    expect(grant).toContain('NOT EXISTS (SELECT 1 FROM mfa_state');
  });
});

describe('the audit statement against the real schema', () => {
  const migrations = join(import.meta.dirname, '..', '..', 'migrations');
  const input = {
    personId: 'c'.repeat(32),
    name: 'Test Admin',
    gender: 'female' as const,
    loginCode: '87654321',
    passwordHash: '$argon2id$synthetic',
    now: 5,
    requestId: 'd'.repeat(32),
  };

  function migrated(): DatabaseSync {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA foreign_keys = ON');
    for (const file of readdirSync(migrations)
      .filter((name) => name.endsWith('.sql'))
      .filter((name) => !isBlocklistData(name))
      .sort()) {
      db.exec(readFileSync(join(migrations, file), 'utf8'));
    }
    return db;
  }
  const count = (db: DatabaseSync, table: string): unknown =>
    (db.prepare(`SELECT count(*) AS n FROM ${table}`).get() as { n: number }).n;

  it('writes one entry, and a second run of the same file writes none and changes nothing', () => {
    const db = migrated();
    const file = renderBootstrapSql(input);
    db.exec(file);
    db.exec(file);
    expect(count(db, 'audit_log')).toBe(1);
    expect(count(db, 'people')).toBe(1);
    expect(count(db, 'account_roles')).toBe(1);
    expect(db.prepare('SELECT person_id, phase, activated_at FROM mfa_state').all()).toEqual([
      { person_id: input.personId, phase: 'awaiting_first_enrolment', activated_at: null },
    ]);
    expect(db.prepare('SELECT actor_id, request_id FROM audit_log').get()).toEqual({
      actor_id: null,
      request_id: input.requestId,
    });
  });

  it('writes no entry when the creating inserts were refused (an admin exists already)', () => {
    const db = migrated();
    db.exec(renderBootstrapSql(input));
    db.exec(renderBootstrapSql({ ...input, personId: 'e'.repeat(32), loginCode: '11112222' }));
    expect(count(db, 'people')).toBe(1);
    expect(count(db, 'audit_log')).toBe(1);
    expect(count(db, 'mfa_state')).toBe(1);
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
      filter: (source) => !isBlocklistData(basename(source)),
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
      announce: () => {},
      db: localDb({ cwd: dir, persistTo: state }),
      name: HOSTILE_NAME,
      gender: 'male' as const,
      makeHasher: async () => createPasswordHasher(() => argon2),
    };
    const first = await bootstrapAdmin(request);
    expect(first.outcome).toBe('created');
    if (first.outcome !== 'created') return;
    expect(first.loginCode).toMatch(/^[0-9]{8}$/);
    expect(first.password).toHaveLength(16);

    const second = await bootstrapAdmin(request);
    expect(second).toEqual({ outcome: 'admin_exists' });

    // One read for every fact: each wrangler start costs seconds, and more under a parallel run.
    const facts = JSON.parse(
      String(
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
              `SELECT json_object(
                'admins', (SELECT count(*) FROM account_roles WHERE role = 'admin'),
                'people', (SELECT count(*) FROM people),
                'name', (SELECT full_name FROM people),
                'mustChange', (SELECT must_change_password FROM accounts),
                'phase', (SELECT phase FROM mfa_state),
                'entries', (SELECT count(*) FROM audit_log),
                'action', (SELECT action FROM audit_log),
                'noActor', (SELECT actor_id IS NULL FROM audit_log),
                'aboutThePerson', (SELECT subject_id = (SELECT id FROM people) FROM audit_log),
                'subjectType', (SELECT subject_type FROM audit_log),
                'requestId', (SELECT request_id FROM audit_log),
                'details', (SELECT details FROM audit_log),
                'passwordHash', (SELECT password_hash FROM accounts)
              ) AS facts`,
            ],
            {
              cwd: dir,
              encoding: 'utf8',
              env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
            },
          ),
        ),
      ),
    ) as Record<string, unknown>;
    // One audit entry, written once (the second run changed nothing): no actor, a maintenance
    // request ID, and details that parse against the audit module's own schema.
    expect(facts).toMatchObject({
      admins: 1,
      people: 1,
      name: HOSTILE_NAME,
      mustChange: 1,
      phase: 'awaiting_first_enrolment',
      entries: 1,
      action: 'account.created',
      noActor: 1,
      aboutThePerson: 1,
      subjectType: 'person',
    });
    expect(String(facts['requestId'])).toMatch(/^[0-9a-f]{32}$/);
    expect(
      AUDIT_ACTIONS['account.created'].details.safeParse(JSON.parse(String(facts['details'])))
        .success,
    ).toBe(true);
    // The stored hash verifies against the printed password, and the password is not stored in the clear.
    const stored = String(facts['passwordHash']);
    expect(stored).not.toContain(first.password);
    expect(await createPasswordHasher(() => argon2).verify(stored, first.password)).toBe(true);
  }, 120_000);
});
