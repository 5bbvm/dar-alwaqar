// Break-glass (D-039.3, design §1.7, D-097): every prefix of the statement list is safe from every
// realistic starting state, the guards make it a no-op for anyone but an active admin, a replayed or
// stale file does nothing, and the command never puts a secret on argv, keeps no file, targets only
// the local database, and prints nothing unless the stored state is confirmed. Synthetic data only.

import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterAll, describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../../src/modules/audit/model/actions.ts';
import {
  createPasswordHasher,
  type PasswordHasher,
} from '../../src/platform/crypto/password-hasher.ts';
import { bootstrapAdmin } from './bootstrap.ts';
import {
  BREAK_GLASS_VALID_MS,
  breakGlass,
  buildBreakGlassStatements,
  confirms,
  displayName,
  findTarget,
  parseLoginCode,
  renderBreakGlassSql,
} from './break-glass.ts';
import { renderStatement } from './local-d1.ts';
import { localDb } from './maintenance-db.ts';
import { isBlocklistData } from './migrations.ts';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'migrations');
const MIGRATION_SQL = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql'))
  .filter((name) => !isBlocklistData(name))
  .sort()
  .map((name) => readFileSync(join(MIGRATIONS, name), 'utf8'));

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const text of MIGRATION_SQL) db.exec(text);
  return db;
}

const OLD_HASH = '$argon2id$synthetic-old';
const NEW_HASH = '$argon2id$synthetic-new';
let counter = 0;
const hexId = (): string => (++counter).toString(16).padStart(32, '0');
const hash64 = (): string => (++counter).toString(16).padStart(64, '0');

type Start = 'active' | 'recovering' | 'awaiting' | 'none';

interface Seeded {
  readonly personId: string;
  readonly loginCode: string;
}

/** An admin in one of the realistic starting states, with a session and a sign-in step. */
function seedAdmin(
  db: DatabaseSync,
  start: Start,
  options: { status?: string; role?: string } = {},
): Seeded {
  const now = Date.now();
  const personId = hexId();
  const loginCode = String(10_000_000 + counter).slice(0, 8);
  const run = (text: string, ...values: (string | number | null)[]) =>
    db.prepare(text).run(...values);
  run(
    `INSERT INTO people (id, full_name, gender, status, created_at, updated_at) VALUES (?, 'Test Admin', 'female', 'active', ?, ?)`,
    personId,
    now,
    now,
  );
  run(
    `INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    personId,
    loginCode,
    OLD_HASH,
    start === 'awaiting' ? 1 : 0,
    options.status ?? 'active',
    now,
    now,
  );
  run(
    `INSERT INTO account_roles (person_id, role) VALUES (?, ?)`,
    personId,
    options.role ?? 'admin',
  );
  run(
    `INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    hash64(),
    personId,
    options.role ?? 'admin',
    now,
    now,
    now + 1e9,
    now + 2e9,
    now,
    now,
  );
  const step = hash64();
  run(
    `INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at) VALUES (?, ?, ?, ?, ?)`,
    step,
    personId,
    start === 'awaiting' ? 'enroll' : 'verify',
    now,
    now + 600_000,
  );
  const state = (phase: string, activatedAt: number | null) =>
    run(
      `INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until,
                              window_started_at, window_failures, alerted_at, updated_at)
       VALUES (?, ?, ?, 4, ?, ?, 7, ?, ?)`,
      personId,
      phase,
      activatedAt,
      now + 3_600_000,
      now - 1000,
      now - 500,
      now,
    );
  const totp = (enrol: string | null) =>
    run(
      `INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at, enrol_id_hash)
       VALUES (?, ?, 'k1', 'iv', 'ct', 0, ?, ?, ?)`,
      hexId(),
      personId,
      now,
      enrol === null ? now : null,
      enrol,
    );
  const passkey = (enrol: string | null) =>
    run(
      `INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, backup_eligible, backed_up, created_at, enrol_id_hash)
       VALUES (?, ?, ?, 'pk', -7, 0, 0, 0, ?, ?)`,
      hexId(),
      personId,
      `cred-${counter}`,
      now,
      enrol,
    );
  const code = (kind: 'recovery' | 'enrolment') =>
    run(
      `INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at) VALUES (?, ?, ?, ?, 'k1', ?, ?)`,
      hexId(),
      personId,
      kind,
      hash64(),
      now,
      kind === 'recovery' ? null : now + 72 * 3_600_000,
    );
  if (start === 'active') {
    state('active', now - 10_000);
    totp(null);
    passkey(null);
    code('recovery');
    code('recovery');
  } else if (start === 'recovering') {
    state('recovering', now - 10_000);
    code('enrolment');
  } else if (start === 'awaiting') {
    state('awaiting_first_enrolment', null);
    totp(step);
    passkey(step);
  }
  return { personId, loginCode };
}

interface Snapshot {
  hash: string;
  mustChange: number;
  phase: string | null;
  confirmedFactors: number;
  codes: number;
  sessions: number;
  pending: number;
  audit: number;
  state: Record<string, unknown> | undefined;
}

function snapshot(db: DatabaseSync, personId: string): Snapshot {
  const one = (text: string): number => (db.prepare(text).get(personId) as { n: number }).n;
  const account = db
    .prepare(
      'SELECT password_hash AS hash, must_change_password AS mustChange FROM accounts WHERE person_id = ?',
    )
    .get(personId) as { hash: string; mustChange: number };
  const state = db.prepare('SELECT * FROM mfa_state WHERE person_id = ?').get(personId) as
    | Record<string, unknown>
    | undefined;
  return {
    ...account,
    phase: (state?.['phase'] as string | undefined) ?? null,
    confirmedFactors:
      one('SELECT count(*) AS n FROM mfa_passkeys WHERE person_id = ? AND enrol_id_hash IS NULL') +
      one('SELECT count(*) AS n FROM mfa_totp WHERE person_id = ? AND enrol_id_hash IS NULL'),
    codes: one('SELECT count(*) AS n FROM mfa_codes WHERE person_id = ?'),
    sessions: one('SELECT count(*) AS n FROM sessions WHERE person_id = ?'),
    pending: one('SELECT count(*) AS n FROM mfa_pending WHERE person_id = ?'),
    audit: one(
      "SELECT count(*) AS n FROM audit_log WHERE subject_id = ? AND action = 'mfa.break_glass'",
    ),
    state,
  };
}

const statementsFor = (
  personId: string,
  overrides: { now?: number; requestId?: string; hash?: string } = {},
) =>
  buildBreakGlassStatements({
    personId,
    passwordHash: overrides.hash ?? NEW_HASH,
    now: overrides.now ?? Date.now(),
    requestId: overrides.requestId ?? hexId(),
  }).map(renderStatement);

/** The enrolment path is open: the login rule's tuple (gate.ts, R5 S1). */
const enrollOpen = (s: Snapshot): boolean =>
  s.phase === 'awaiting_first_enrolment' && s.mustChange === 1;

describe('every prefix of the statements is safe (design §1.7, D-097)', () => {
  const starts: Start[] = ['active', 'recovering', 'awaiting', 'none'];
  it.each(starts)('from %s', (start) => {
    const probe = migrated();
    const { personId } = seedAdmin(probe, start);
    const statements = statementsFor(personId);
    expect(statements).toHaveLength(10);
    const initial = snapshot(probe, personId);
    for (let k = 0; k <= statements.length; k += 1) {
      const db = migrated();
      const seeded = seedAdmin(db, start);
      const run = statementsFor(seeded.personId);
      for (const statement of run.slice(0, k)) db.exec(statement);
      const s = snapshot(db, seeded.personId);
      const label = `${start}, after ${k}`;
      // Confirmed factors and codes are removed only once the password is this run's.
      if (s.confirmedFactors < initial.confirmedFactors || s.codes < initial.codes) {
        expect(s.hash, label).toBe(NEW_HASH);
      }
      // The old password never newly reaches the enrolment path.
      if (s.hash === OLD_HASH && enrollOpen(s)) expect(enrollOpen(initial), label).toBe(true);
      // Starting outside it, the enrolment path opens only once statement 8 ran.
      if (!enrollOpen(initial) && enrollOpen(s)) expect(k, label).toBeGreaterThanOrEqual(8);
      // The enrolment phase never coexists with a confirmed factor it did not start with.
      if (s.phase === 'awaiting_first_enrolment' && k >= 8) {
        expect(s.confirmedFactors + s.codes, label).toBe(0);
      }
    }
  });

  it.each(starts)('a full run from %s leaves first enrolment and nothing else', (start) => {
    const db = migrated();
    const { personId } = seedAdmin(db, start);
    for (const statement of statementsFor(personId)) db.exec(statement);
    const s = snapshot(db, personId);
    expect(s).toMatchObject({
      hash: NEW_HASH,
      mustChange: 1,
      phase: 'awaiting_first_enrolment',
      confirmedFactors: 0,
      codes: 0,
      sessions: 0,
      pending: 0,
      audit: 1,
    });
    expect(s.state).toMatchObject({ activated_at: null, consecutive_failures: 0, delay_until: 0 });
    expect(
      db.prepare('SELECT count(*) AS n FROM mfa_totp WHERE person_id = ?').get(personId),
    ).toEqual({ n: 0 });
    expect(
      db.prepare('SELECT count(*) AS n FROM mfa_passkeys WHERE person_id = ?').get(personId),
    ).toEqual({ n: 0 });
  });
});

describe('the statements', () => {
  it('keep the alert window and clear the delay (as a peer reset, D-096)', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const before = snapshot(db, personId).state;
    for (const statement of statementsFor(personId)) db.exec(statement);
    expect(snapshot(db, personId).state).toMatchObject({
      window_started_at: before?.['window_started_at'],
      window_failures: 7,
      alerted_at: before?.['alerted_at'],
      consecutive_failures: 0,
      delay_until: 0,
    });
  });

  it('write one entry whose details match the audit module’s registered schema', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const requestId = hexId();
    for (const statement of statementsFor(personId, { requestId })) db.exec(statement);
    const row = db
      .prepare("SELECT * FROM audit_log WHERE action = 'mfa.break_glass'")
      .get() as Record<string, unknown>;
    expect(row).toMatchObject({
      actor_id: null,
      subject_type: 'person',
      subject_id: personId,
      request_id: requestId,
    });
    expect(
      AUDIT_ACTIONS['mfa.break_glass'].details.safeParse(JSON.parse(String(row['details'])))
        .success,
    ).toBe(true);
    expect(AUDIT_ACTIONS['mfa.break_glass'].notice).toBe(true);
  });

  it.each([
    ['an unknown person', 'unknown'],
    ['a non-admin', 'teacher'],
    ['a disabled admin', 'disabled'],
  ])('change nothing at all for %s', (_label, kind) => {
    const db = migrated();
    const seeded =
      kind === 'teacher'
        ? seedAdmin(db, 'none', { role: 'teacher' })
        : kind === 'disabled'
          ? seedAdmin(db, 'active', { status: 'disabled' })
          : seedAdmin(db, 'active');
    const target = kind === 'unknown' ? hexId() : seeded.personId;
    const before = snapshot(db, seeded.personId);
    for (const statement of statementsFor(target)) db.exec(statement);
    expect(snapshot(db, seeded.personId)).toEqual(before);
    expect(db.prepare('SELECT count(*) AS n FROM audit_log').get()).toEqual({ n: 0 });
  });

  it('change nothing when the file is applied again, and write no second entry', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const file = statementsFor(personId);
    for (const statement of file) db.exec(statement);
    const after = snapshot(db, personId);
    for (const statement of file) db.exec(statement);
    expect(snapshot(db, personId)).toEqual(after);
  });

  // Each guard on its own: the statements are applied out of order, or after a change, so that only
  // the guard under test can stop them.
  it.each(['active', 'recovering', 'awaiting', 'none'] as const)(
    'change nothing without this run’s audit entry (statement 1 skipped), from %s',
    (start) => {
      const db = migrated();
      const { personId } = seedAdmin(db, start);
      const before = snapshot(db, personId);
      for (const statement of statementsFor(personId).slice(1)) db.exec(statement);
      expect(snapshot(db, personId)).toEqual(before);
    },
  );

  it.each(['active', 'recovering'] as const)(
    'keep every factor and the phase while the password is not this run’s (statement 4 skipped), from %s',
    (start) => {
      const db = migrated();
      const { personId } = seedAdmin(db, start);
      const before = snapshot(db, personId);
      const file = statementsFor(personId);
      for (const statement of [...file.slice(0, 3), ...file.slice(4)]) db.exec(statement);
      const after = snapshot(db, personId);
      expect(after).toMatchObject({
        hash: OLD_HASH,
        confirmedFactors: before.confirmedFactors,
        codes: before.codes,
        phase: before.phase,
      });
      expect(enrollOpen(after)).toBe(false);
      expect(after.state).toEqual(before.state);
    },
  );

  it('are inert past ten minutes even with this run’s entry in place (a replayed file)', () => {
    const now = Date.now() - BREAK_GLASS_VALID_MS - 60_000;
    for (const keepHash of [true, false]) {
      const db = migrated();
      const { personId } = seedAdmin(db, 'active');
      const requestId = hexId();
      // The entry as a fresh statement 1 wrote it, then the admin re-enrolled: a session, a TOTP,
      // phase active. With the run's own hash kept, only freshness stops 2, 3 and 5–10; with another
      // hash and an old timestamp, only freshness stops 4.
      db.exec(statementsFor(personId, { requestId })[0] ?? '');
      db.prepare(
        `UPDATE accounts SET password_hash = ?, must_change_password = ?, updated_at = 0 WHERE person_id = ?`,
      ).run(keepHash ? NEW_HASH : '$argon2id$chosen-later', keepHash ? 1 : 0, personId);
      const before = snapshot(db, personId);
      const stale = statementsFor(personId, { requestId, now }).slice(1);
      for (const statement of stale) db.exec(statement);
      expect(snapshot(db, personId), `keepHash ${keepHash}`).toEqual(before);
    }
  });

  it('leave a completed re-enrolment alone when the file is replayed within ten minutes', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const file = statementsFor(personId);
    for (const statement of file) db.exec(statement);
    expect(snapshot(db, personId)).toMatchObject({
      phase: 'awaiting_first_enrolment',
      confirmedFactors: 0,
    });
    // The admin then chose a new password and enrolled.
    const now = Date.now() + 1000;
    db.prepare(
      `UPDATE accounts SET password_hash = '$argon2id$chosen-later', must_change_password = 0, updated_at = ? WHERE person_id = ?`,
    ).run(now, personId);
    db.prepare(`UPDATE mfa_state SET phase = 'active', activated_at = ? WHERE person_id = ?`).run(
      now,
      personId,
    );
    db.prepare(
      `INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
       VALUES (?, ?, 'k1', 'iv', 'ct', 0, ?, ?)`,
    ).run(hexId(), personId, now, now);
    db.prepare(
      `INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
       VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)`,
    ).run(hash64(), personId, now, now, now + 1e9, now + 2e9, now, now);
    const before = snapshot(db, personId);
    expect(before).toMatchObject({ sessions: 1, confirmedFactors: 1, phase: 'active' });
    for (const statement of file) db.exec(statement);
    expect(snapshot(db, personId)).toEqual(before);
  });

  it('leave a re-enrolment alone when replayed before the forced password change (activation does not touch accounts)', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const file = statementsFor(personId);
    for (const statement of file) db.exec(statement);
    // The admin enrolled with the temporary password still in place: the password change is owed.
    const now = Date.now() + 1000;
    db.prepare(
      `UPDATE mfa_state SET phase = 'active', activated_at = ?, updated_at = ? WHERE person_id = ?`,
    ).run(now, now, personId);
    db.prepare(
      `INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
       VALUES (?, ?, 'k1', 'iv', 'ct', 0, ?, ?)`,
    ).run(hexId(), personId, now, now);
    db.prepare(
      `INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
       VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)`,
    ).run(hash64(), personId, now, now, now + 1e9, now + 2e9, now, now);
    const before = snapshot(db, personId);
    expect(before).toMatchObject({
      mustChange: 1,
      sessions: 1,
      confirmedFactors: 1,
      phase: 'active',
    });
    for (const statement of file) db.exec(statement);
    expect(snapshot(db, personId)).toEqual(before);
  });

  it('are inert once the run is more than ten minutes old: a replayed file does nothing', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const before = snapshot(db, personId);
    const stale = statementsFor(personId, { now: Date.now() - BREAK_GLASS_VALID_MS - 60_000 });
    for (const statement of stale) db.exec(statement);
    expect(snapshot(db, personId)).toEqual(before);
  });

  it('let a new run complete a reset that stopped after any statement', () => {
    for (let k = 0; k <= 10; k += 1) {
      const db = migrated();
      const { personId } = seedAdmin(db, 'active');
      for (const statement of statementsFor(personId, { hash: '$argon2id$first-run' }).slice(0, k))
        db.exec(statement);
      for (const statement of statementsFor(personId)) db.exec(statement);
      expect(snapshot(db, personId), `stopped after ${k}`).toMatchObject({
        hash: NEW_HASH,
        mustChange: 1,
        phase: 'awaiting_first_enrolment',
        confirmedFactors: 0,
        codes: 0,
        sessions: 0,
        pending: 0,
      });
    }
  });

  it('end a session and an enrolment step opened between the first deletes and the password change', () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'awaiting');
    const file = statementsFor(personId);
    for (const statement of file.slice(0, 3)) db.exec(statement);
    const now = Date.now();
    db.prepare(
      `INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
       VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)`,
    ).run(hash64(), personId, now, now, now + 1e9, now + 2e9, now, now);
    db.prepare(
      `INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at) VALUES (?, ?, 'enroll', ?, ?)`,
    ).run(hash64(), personId, now, now + 600_000);
    for (const statement of file.slice(3)) db.exec(statement);
    expect(snapshot(db, personId)).toMatchObject({
      sessions: 0,
      pending: 0,
      phase: 'awaiting_first_enrolment',
    });
  });

  it("leave another admin's sessions, factors and state untouched", () => {
    const db = migrated();
    const { personId } = seedAdmin(db, 'active');
    const other = seedAdmin(db, 'active');
    const before = snapshot(db, other.personId);
    for (const statement of statementsFor(personId)) db.exec(statement);
    expect(snapshot(db, other.personId)).toEqual(before);
  });

  it('refuse malformed IDs before building any SQL, and render hostile text as literals', () => {
    expect(() => statementsFor('not-an-id')).toThrow('32 lowercase hex');
    expect(() => statementsFor(hexId(), { requestId: "x'; DROP TABLE accounts; --" })).toThrow();
    const sqlText = renderBreakGlassSql({
      personId: hexId(),
      passwordHash: "$x'); DROP TABLE accounts; --",
      now: Date.now(),
      requestId: hexId(),
    });
    expect(sqlText).toContain("'$x''); DROP TABLE accounts; --'");
    const db = migrated();
    db.exec(sqlText);
    expect(
      db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'accounts'").get(),
    ).toEqual({ n: 1 });
  });
});

describe('the prompts', () => {
  it('accept exactly 8 ASCII digits as a login code', () => {
    expect(parseLoginCode(' 01234567 ')).toBe('01234567');
    for (const bad of ['1234567', '123456789', '1234567a', '١٢٣٤٥٦٧٨', "1234'678", '']) {
      expect(() => parseLoginCode(bad), bad).toThrow('8 digits');
    }
  });

  it('confirm only on exactly "RESET <code>", removing just the line ending', () => {
    expect(confirms('RESET 01234567', '01234567')).toBe(true);
    expect(confirms('RESET 01234567\r\n', '01234567')).toBe(true);
    for (const bad of [
      'reset 01234567',
      'RESET 01234567 ',
      ' RESET 01234567',
      'RESET 76543210',
      'RESET',
      'yes',
    ]) {
      expect(confirms(bad, '01234567'), bad).toBe(false);
    }
  });

  it('show a stored name with escape sequences and direction overrides made visible', () => {
    expect(displayName('Test Admin')).toEqual({ text: 'Test Admin', altered: false });
    expect(displayName('اسم تجريبي')).toEqual({ text: 'اسم تجريبي', altered: false });
    const hostile = displayName('Test\u001b[2K\u001b[1AOther\u202eRLO\u2028');
    expect(hostile.altered).toBe(true);
    expect(hostile.text).toBe('Test\\u{1b}[2K\\u{1b}[1AOther\\u{202e}RLO\\u{2028}');
    expect(hostile.text).not.toMatch(/[\p{Cc}\p{Cf}\p{Zl}]/u);
  });

  it('also show lone surrogates, private-use, unassigned and look-alike spaces, never U+0020', () => {
    const cases: [string, string][] = [
      ['A\uD800B', 'A\\u{d800}B'],
      ['AB', 'A\\u{e000}B'],
      ['A\u{E0080}B', 'A\\u{e0080}B'],
      ['A B', 'A\\u{a0}B'],
      ['A B', 'A\\u{2003}B'],
      ['A　B', 'A\\u{3000}B'],
    ];
    for (const [input, shown] of cases) {
      expect(displayName(input), shown).toEqual({ text: shown, altered: true });
    }
    expect(displayName('A B')).toEqual({ text: 'A B', altered: false });
  });
});

// The command's logic end to end against node:sqlite through an injected runner that behaves as
// `wrangler d1 execute --local --json` does: what would run is visible to the test.
describe('the command logic, with an injected runner', () => {
  // A fast stand-in for the real hasher: a reversible tag, not a hash, so nothing here looks like
  // password storage. The command's own hashing is tested with the real hasher elsewhere.
  const fakeHasher = async (): Promise<PasswordHasher> => ({
    hash: async (password) => `$fake$${Buffer.from(password).toString('hex')}`,
    verify: async (encoded, password) =>
      encoded === `$fake$${Buffer.from(password).toString('hex')}`,
  });

  interface Call {
    readonly args: readonly string[];
    readonly env: NodeJS.ProcessEnv;
    readonly file?: string;
    readonly content?: string;
  }

  function runner(db: DatabaseSync, options: { failFile?: boolean; skipFile?: boolean } = {}) {
    const calls: Call[] = [];
    const exec = (
      _file: string,
      args: readonly string[],
      opts: { cwd: string; env: NodeJS.ProcessEnv },
    ) => {
      const fileIndex = args.indexOf('--file');
      if (fileIndex >= 0) {
        const path = String(args[fileIndex + 1]);
        calls.push({ args, env: opts.env, file: path, content: readFileSync(path, 'utf8') });
        if (options.failFile) throw new Error('wrangler failed');
        if (!options.skipFile) db.exec(readFileSync(path, 'utf8'));
        return '[{"results":[],"success":true}]';
      }
      calls.push({ args, env: opts.env });
      const command = String(args[args.indexOf('--command') + 1]);
      return `log preamble\n${JSON.stringify([{ results: db.prepare(command).all(), success: true }])}`;
    };
    return { calls, exec };
  }

  it('finds only an active admin by login code, and reads the name', async () => {
    const db = migrated();
    const admin = seedAdmin(db, 'active');
    const teacher = seedAdmin(db, 'none', { role: 'teacher' });
    const disabled = seedAdmin(db, 'active', { status: 'disabled' });
    const { exec } = runner(db);
    const local = localDb({ cwd: '.' }, exec);
    expect(await findTarget(local, admin.loginCode)).toEqual({
      personId: admin.personId,
      name: 'Test Admin',
    });
    expect(await findTarget(local, teacher.loginCode)).toBeNull();
    expect(await findTarget(local, disabled.loginCode)).toBeNull();
    expect(await findTarget(local, '99999999')).toBeNull();
  });

  it('applies the reset, returns a password that verifies, and pins the local target', async () => {
    const db = migrated();
    const admin = seedAdmin(db, 'active');
    const { calls, exec } = runner(db);
    process.env['CLOUDFLARE_ENV'] = 'production';
    try {
      const result = await breakGlass(
        { db: localDb({ cwd: '.', persistTo: 'state' }, exec), makeHasher: fakeHasher },
        {
          personId: admin.personId,
          name: 'Test Admin',
        },
      );
      expect(result.applied).toBe(true);
      if (!result.applied) return;
      expect(result.password).toMatch(/^[A-HJ-NP-Za-km-z2-9]{16}$/);
      expect(snapshot(db, admin.personId)).toMatchObject({
        phase: 'awaiting_first_enrolment',
        sessions: 0,
      });
      for (const call of calls) {
        expect(call.args).toContain('--local');
        for (const flag of ['--remote', '--preview', '--env', '-e'])
          expect(call.args).not.toContain(flag);
        expect(call.args.join(' ')).not.toContain(result.password);
        expect(call.env['CLOUDFLARE_ENV']).toBeUndefined();
        expect(
          call.args.slice(call.args.indexOf('--persist-to'), call.args.indexOf('--persist-to') + 2),
        ).toEqual(['--persist-to', 'state']);
      }
      // The file existed only while it ran, and held the hash, never the password.
      const applied = calls.find((call) => call.file !== undefined);
      const file = applied?.file ?? '';
      expect(file).not.toBe('');
      const stored = String(
        db
          .prepare('SELECT password_hash AS h FROM accounts WHERE person_id = ?')
          .get(admin.personId)?.['h'],
      );
      expect(applied?.content).toContain(stored);
      expect(applied?.content).not.toContain(result.password);
      expect(existsSync(file)).toBe(false);
      expect(existsSync(dirname(file))).toBe(false);
    } finally {
      delete process.env['CLOUDFLARE_ENV'];
    }
  });

  it('removes the file when the run fails, and prints nothing when the state is not confirmed', async () => {
    const db = migrated();
    const admin = seedAdmin(db, 'active');
    const target = { personId: admin.personId, name: 'Test Admin' };
    const failing = runner(db, { failFile: true });
    expect(
      await breakGlass({ db: localDb({ cwd: '.' }, failing.exec), makeHasher: fakeHasher }, target),
    ).toEqual({
      applied: false,
      problem: 'The local database command reported a failure.',
      requestId: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
    expect(existsSync(dirname(failing.calls[0]?.file ?? ''))).toBe(false);
    const skipped = runner(db, { skipFile: true });
    expect(
      await breakGlass({ db: localDb({ cwd: '.' }, skipped.exec), makeHasher: fakeHasher }, target),
    ).toEqual({ applied: false, requestId: expect.stringMatching(/^[0-9a-f]{32}$/) });
  });
});

describe('break-glass against a local wrangler database', () => {
  const dir = mkdtempSync(join(tmpdir(), 'dar-alwaqar-break-glass-test-'));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('resets an enrolled admin, and the printed password verifies', async () => {
    cpSync(MIGRATIONS, join(dir, 'migrations'), {
      recursive: true,
      filter: (source) => !isBlocklistData(basename(source)),
    });
    writeFileSync(
      join(dir, 'wrangler.json'),
      JSON.stringify({
        name: 'break-glass-test',
        compatibility_date: '2026-11-27',
        send_metrics: false,
        d1_databases: [
          {
            binding: 'DB',
            database_name: 'break-glass',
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
    const wrangler = (args: string[]): string =>
      execFileSync(
        process.execPath,
        [wranglerBin, 'd1', ...args, '--local', '--persist-to', state],
        {
          cwd: dir,
          encoding: 'utf8',
          env: { ...process.env, CI: 'true', WRANGLER_SEND_METRICS: 'false' },
        },
      );
    wrangler(['migrations', 'apply', 'DB']);

    const { default: init } = await import('@phi-ag/argon2/node');
    const argon2 = await init();
    const makeHasher = async () => createPasswordHasher(() => argon2);
    const db = localDb({ cwd: dir, persistTo: state });
    const created = await bootstrapAdmin({
      announce: () => {},
      db,
      name: 'Test Admin',
      gender: 'male',
      makeHasher,
    });
    expect(created.outcome).toBe('created');
    if (created.outcome !== 'created') return;
    // Make the bootstrapped admin enrolled and active, with a factor, a code and a session.
    const now = Date.now();
    const seed = join(dir, 'seed.sql');
    writeFileSync(
      seed,
      `UPDATE accounts SET must_change_password = 0;
       UPDATE mfa_state SET phase = 'active', activated_at = ${now};
       INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at)
         SELECT '${'a'.repeat(32)}', person_id, 'k1', 'iv', 'ct', 0, ${now}, ${now} FROM accounts;
       INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at)
         SELECT '${'b'.repeat(32)}', person_id, 'recovery', '${'c'.repeat(64)}', 'k1', ${now} FROM accounts;
       INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at)
         SELECT '${'d'.repeat(64)}', person_id, 'admin', ${now}, ${now}, ${now + 1e9}, ${now + 2e9}, ${now}, ${now} FROM accounts;`,
    );
    wrangler(['execute', 'DB', '--file', seed]);

    const target = await findTarget(db, created.loginCode);
    expect(target).not.toBeNull();
    if (target === null) return;
    const result = await breakGlass({ db, makeHasher }, target);
    expect(result.applied).toBe(true);
    if (!result.applied) return;
    const value = (command: string): unknown => {
      const out = wrangler(['execute', 'DB', '--json', '--command', command]);
      const rows = (
        JSON.parse(out.slice(out.indexOf('['))) as { results: Record<string, unknown>[] }[]
      )[0]?.results;
      return rows?.[0] === undefined ? undefined : Object.values(rows[0])[0];
    };
    expect(value('SELECT phase FROM mfa_state')).toBe('awaiting_first_enrolment');
    expect(value('SELECT must_change_password FROM accounts')).toBe(1);
    expect(value('SELECT count(*) FROM mfa_totp')).toBe(0);
    expect(value('SELECT count(*) FROM mfa_codes')).toBe(0);
    expect(value('SELECT count(*) FROM sessions')).toBe(0);
    expect(
      value("SELECT count(*) FROM audit_log WHERE action = 'mfa.break_glass' AND actor_id IS NULL"),
    ).toBe(1);
    const stored = String(value('SELECT password_hash FROM accounts'));
    expect(stored).not.toContain(result.password);
    expect(await createPasswordHasher(() => argon2).verify(stored, result.password)).toBe(true);
  }, 180_000);
});
