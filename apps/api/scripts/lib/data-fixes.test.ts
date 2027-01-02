// The staging data fixes against the real schema (D-106): the synthetic member is valid and created
// once, and the three audit fixes are refused by the triggers with the text the runbook asks for.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { AUDIT_ACTIONS } from '../../src/modules/audit/model/actions.ts';
import { isBlocklistData } from './migrations.ts';

const api = join(import.meta.dirname, '..', '..');
const fix = (name: string): string =>
  readFileSync(join(api, 'data-fixes', 'staging', name), 'utf8');
const shared = (name: string): string =>
  readFileSync(join(api, 'data-fixes', 'closed', name), 'utf8');

function migrated(): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  for (const name of readdirSync(join(api, 'migrations'))
    .filter((file) => file.endsWith('.sql') && !isBlocklistData(file))
    .sort()) {
    db.exec(readFileSync(join(api, 'migrations', name), 'utf8'));
  }
  return db;
}

describe('the staging data fixes', () => {
  it('create one member with no role, once, with a valid audit entry', () => {
    const db = migrated();
    db.exec(fix('0001_synthetic_member.sql'));
    db.exec(fix('0001_synthetic_member.sql'));
    const all = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
    expect(all('people')).toHaveLength(1);
    expect(all('accounts')).toHaveLength(1);
    expect(all('account_roles')).toHaveLength(0);
    const entries = all('audit_log');
    expect(entries).toHaveLength(1);
    const details: unknown = JSON.parse(String(entries[0]?.['details']));
    expect(AUDIT_ACTIONS['account.created'].details.safeParse(details).success).toBe(true);
  });

  it('create a second person for the erasure drill, and no account for them once erased', () => {
    const db = migrated();
    db.exec(fix('0001_synthetic_member.sql'));
    db.exec(fix('0005_synthetic_erasure_subject.sql'));
    db.exec(fix('0005_synthetic_erasure_subject.sql'));
    const all = (table: string) => db.prepare(`SELECT * FROM ${table}`).all();
    expect(all('people')).toHaveLength(2);
    expect(all('accounts')).toHaveLength(2);
    expect(all('account_roles')).toHaveLength(0);
    const entries = all('audit_log');
    expect(entries).toHaveLength(2);
    const details: unknown = JSON.parse(String(entries[1]?.['details']));
    expect(AUDIT_ACTIONS['account.created'].details.safeParse(details).success).toBe(true);
    const subject = '5a'.repeat(15) + '02';
    db.prepare('DELETE FROM accounts WHERE person_id = ?').run(subject);
    db.prepare(
      "UPDATE people SET full_name = NULL, gender = NULL, status = 'anonymised', erased_at = 1 WHERE id = ?",
    ).run(subject);
    db.exec(fix('0005_synthetic_erasure_subject.sql'));
    expect(all('accounts')).toHaveLength(1);
  });

  it('0008 is refused by the overlap trigger, and by nothing else', () => {
    const db = migrated();
    expect(() => db.exec(fix('0008_schedule_overlap_refused.sql'))).toThrow(
      'section_schedule overlaps',
    );
  });

  it('0007 checks the computed column and leaves nothing behind', () => {
    const db = migrated();
    const objects = () => db.prepare('SELECT name FROM sqlite_master ORDER BY name').all();
    const before = objects();
    db.exec(fix('0007_search_key_proof.sql'));
    db.exec(fix('0007_search_key_proof.sql'));
    expect(objects()).toEqual(before);
    // Not vacuous: a column that folds one letter less is refused.
    const weaker = fix('0007_search_key_proof.sql').replace('char(1577), char(1607)', "'x', 'y'");
    expect(() => db.exec(weaker)).toThrow(/malformed JSON/);
  });

  it('0006 fails at its first statement, and its second one would be seen', () => {
    const db = migrated();
    const retired = () => db.prepare('SELECT code FROM retired_login_codes').all();
    expect(() => db.exec(fix('0006_stops_at_first_failure.sql'))).toThrow(/malformed JSON/);
    expect(retired()).toEqual([]);
    db.exec(fix('0006_stops_at_first_failure.sql').split(/;\s*\n/)[1] ?? '');
    expect(retired()).toHaveLength(1);
  });

  it.each([
    '0002_audit_update_refused.sql',
    '0003_audit_delete_refused.sql',
    '0004_audit_replace_refused.sql',
  ])('%s is refused by the trigger and changes nothing', (name) => {
    const db = migrated();
    db.exec(fix('0001_synthetic_member.sql'));
    const before = db.prepare('SELECT * FROM audit_log').all();
    expect(() => db.exec(fix(name))).toThrow('audit_log is append-only');
    expect(db.prepare('SELECT * FROM audit_log').all()).toEqual(before);
  });
});

describe('the sign-in reset after a restore (D-110, answer F)', () => {
  const RESET = '0001_signin_reset_after_restore.sql';
  const ADMIN = 'a1'.repeat(16);
  const OTHER = 'b2'.repeat(16);
  const hex = (n: number) => n.toString(16).padStart(32, '0');
  const hash = (n: number) => n.toString(16).padStart(64, '0');
  const TABLES = [
    'sessions',
    'mfa_pending',
    'mfa_state',
    'mfa_totp',
    'mfa_passkeys',
    'mfa_codes',
    'push_subscriptions',
    'push_outbox',
  ];
  const KEPT = ['people', 'accounts', 'account_roles', 'erasure_requests'];

  /** Two admins with sessions, steps, both factors, codes and a phone, as a restored copy would hold them. */
  function restored(): DatabaseSync {
    const db = migrated();
    const now = Date.now();
    const run = (text: string, ...values: (string | number | null)[]) =>
      db.prepare(text).run(...values);
    [ADMIN, OTHER].forEach((person, i) => {
      run(
        `INSERT INTO people (id, full_name, gender, status, created_at, updated_at) VALUES (?, 'مشرف تجريبي', 'female', 'active', ?, ?)`,
        person,
        now,
        now,
      );
      run(
        `INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at) VALUES (?, ?, 'h', 0, 'active', ?, ?)`,
        person,
        String(20_000_000 + i),
        now,
        now,
      );
      run(`INSERT INTO account_roles (person_id, role) VALUES (?, 'admin')`, person);
      run(
        `INSERT INTO sessions (id_hash, person_id, active_role, created_at, last_seen_at, idle_expires_at, absolute_expires_at, reauth_at, mfa_at) VALUES (?, ?, 'admin', ?, ?, ?, ?, ?, ?)`,
        hash(i + 1),
        person,
        now,
        now,
        now + 1e9,
        now + 2e9,
        now,
        now,
      );
      run(
        `INSERT INTO mfa_pending (id_hash, person_id, purpose, created_at, expires_at) VALUES (?, ?, 'enroll', ?, ?)`,
        hash(i + 10),
        person,
        now,
        now + 600_000,
      );
      run(
        `INSERT INTO mfa_state (person_id, phase, activated_at, consecutive_failures, delay_until, window_started_at, window_failures, updated_at) VALUES (?, 'active', ?, 0, 0, 0, 0, ?)`,
        person,
        now,
        now,
      );
      run(
        `INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at, enrol_id_hash) VALUES (?, ?, 'k1', 'iv', 'ct', 0, ?, ?, NULL)`,
        hex(i + 1),
        person,
        now,
        now,
      );
      run(
        `INSERT INTO mfa_totp (id, person_id, key_id, iv, ciphertext, last_used_step, created_at, confirmed_at, enrol_id_hash) VALUES (?, ?, 'k1', 'iv', 'ct', 0, ?, NULL, ?)`,
        hex(i + 20),
        person,
        now,
        hash(i + 10),
      );
      run(
        `INSERT INTO mfa_passkeys (id, person_id, credential_id, public_key, alg, sign_count, backup_eligible, backed_up, created_at) VALUES (?, ?, ?, 'pk', -7, 0, 0, 0, ?)`,
        hex(i + 40),
        person,
        `cred-${i}`,
        now,
      );
      run(
        `INSERT INTO mfa_codes (id, person_id, kind, code_hmac, key_id, created_at, expires_at) VALUES (?, ?, 'recovery', ?, 'k1', ?, NULL)`,
        hex(i + 60),
        person,
        hash(i + 60),
        now,
      );
      run(
        `INSERT INTO push_subscriptions (id, person_id, endpoint, vapid_key_id, registered_at) VALUES (?, ?, ?, 'v1', ?)`,
        hex(i + 80),
        person,
        `https://fcm.googleapis.com/fcm/send/${i}`,
        now,
      );
      run(`INSERT INTO push_outbox (subscription_id, not_before) VALUES (?, ?)`, hex(i + 80), now);
    });
    db.exec(fix('0001_synthetic_member.sql'));
    return db;
  }

  /** An erasure request in the state the restore's preview or reconciliation leaves. */
  function request(db: DatabaseSync, kind: string, state: string, finishedAgoMs: number): void {
    const now = Date.now();
    db.prepare(
      `INSERT INTO erasure_requests (id, kind, created_at, expires_at, state, finished_at) VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(
      hex(Math.floor(Math.random() * 1e12)),
      kind,
      now - finishedAgoMs - 1000,
      now + 1e9,
      state,
      now - finishedAgoMs,
    );
  }

  const counts = (db: DatabaseSync, tables: readonly string[]) =>
    Object.fromEntries(
      tables.map((table) => [
        table,
        Number(db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get()?.['n']),
      ]),
    );

  it.each([
    ['no erasure request at all', () => {}],
    [
      'only one that finished 7 hours ago',
      (db: DatabaseSync) => request(db, 'preview', 'done', 7 * 3_600_000),
    ],
    ['a preview that was refused', (db: DatabaseSync) => request(db, 'preview', 'refused', 60_000)],
    ['an erasure of one person', (db: DatabaseSync) => request(db, 'erase', 'done', 60_000)],
  ])('refuses with %s, and changes nothing', (_name, prepare) => {
    const db = restored();
    prepare(db);
    const before = counts(db, [...TABLES, ...KEPT, 'audit_log']);
    expect(() => db.exec(shared(RESET))).toThrow(/malformed JSON/);
    expect(counts(db, [...TABLES, ...KEPT, 'audit_log'])).toEqual(before);
  });

  it('guards every statement on its own, in case D1 runs them one at a time', () => {
    const statements = shared(RESET)
      .split(/;\s*\n/)
      .map((text) => text.replace(/^\s*--.*$/gm, '').trim())
      .filter((text) => text !== '');
    expect(statements.length).toBe(9);
    const db = restored();
    request(db, 'preview', 'done', 7 * 3_600_000);
    const before = counts(db, [...TABLES, ...KEPT, 'audit_log']);
    const [first, ...rest] = statements;
    expect(() => db.exec(`${first};`)).toThrow(/malformed JSON/);
    for (const statement of rest) db.exec(`${statement};`);
    expect(counts(db, [...TABLES, ...KEPT, 'audit_log'])).toEqual(before);
  });

  it.each(['preview', 'reconcile'])(
    'after a %s that finished in the last 6 hours, ends every session and removes every factor and phone, once',
    (kind) => {
      const db = restored();
      request(db, kind, 'done', 60_000);
      const kept = counts(db, KEPT);
      const entriesBefore = counts(db, ['audit_log'])['audit_log'] ?? 0;
      db.exec(shared(RESET));
      expect(counts(db, TABLES)).toEqual(Object.fromEntries(TABLES.map((table) => [table, 0])));
      expect(counts(db, KEPT)).toEqual(kept);
      // One entry per admin (the synthetic member has no role), valid for the registry.
      const entries = db
        .prepare(
          `SELECT * FROM audit_log WHERE action = 'mfa.cleared_after_restore' ORDER BY subject_id`,
        )
        .all();
      expect(entries.map((entry) => entry['subject_id'])).toEqual([ADMIN, OTHER]);
      for (const entry of entries) {
        expect(entry['actor_id']).toBeNull();
        expect(entry['subject_type']).toBe('person');
        expect(String(entry['request_id'])).toMatch(/^[0-9a-f]{32}$/);
        const details: unknown = JSON.parse(String(entry['details']));
        expect(AUDIT_ACTIONS['mfa.cleared_after_restore'].details.safeParse(details).success).toBe(
          true,
        );
      }
      // Idempotent: the second run deletes and writes nothing more, and does not fail.
      expect(() => db.exec(shared(RESET))).not.toThrow();
      expect(counts(db, KEPT)).toEqual(kept);
      expect(counts(db, ['audit_log'])['audit_log']).toBe(entriesBefore + 2);
    },
  );
});
