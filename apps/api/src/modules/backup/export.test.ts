// The nightly backup in workerd (T0.8c, D-108): the real D1, the real bucket and the real encryption, and
// the parts opened again with a key made for this run. Synthetic data only.
import { env } from 'cloudflare:workers';
import { startTrace } from '@dar-alwaqar/shared';
import {
  Decrypter,
  generateHybridIdentity,
  generateX25519Identity,
  identityToRecipient,
} from 'age-encryption';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createAgeEncryptor, keyFingerprint } from '../../platform/crypto/age.ts';
import { sha256Hex, sha256HexOf } from '../../platform/crypto/digest.ts';
import { randomId } from '../../platform/crypto/tokens.ts';
import { createJobRunner } from '../../platform/jobs/runner.ts';
import { NIGHTLY_EXPORT } from '../../platform/jobs/schedules.ts';
import { createLogger } from '../../platform/observability/logger.ts';
import { requireObjectStore } from '../../platform/storage/binding.ts';
import { createFixture } from '../../testing/accounts-fixture.workerd.ts';
import { seedSession } from '../../testing/harness.ts';
import { enrolledAdmin } from '../../testing/mfa-fixture.workerd.ts';
import { EXCLUDED_TABLES, INCLUDED_TABLES, type IncludedTable } from './model/format.ts';
import { readState } from './repository.ts';
import { createExportJob, type ExportDeps, RETRY_DELAYS_MS } from './service/export.ts';

const fx = createFixture();
const store = requireObjectStore(env, 'BACKUPS');
let identity = '';
let recipient = '';

beforeAll(async () => {
  // The kind `age-keygen` makes by default.
  identity = await generateHybridIdentity();
  recipient = await identityToRecipient(identity);
});

const encryptionTo = (key: string) => ({
  encrypt: createAgeEncryptor(key),
  fingerprint: () => keyFingerprint(key),
});

function setup(overrides: Partial<ExportDeps> = {}) {
  const lines: string[] = [];
  const waits: number[] = [];
  const alerts: number[] = [];
  const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
  const job = createExportJob({
    db: fx.db,
    store,
    environment: 'staging',
    encryption: encryptionTo(recipient),
    alert: async (_scope, now) => {
      alerts.push(now);
    },
    sleep: async (ms) => {
      waits.push(ms);
    },
    ...overrides,
  });
  const run = (now: number) => job.run({ logger, trace: startTrace('cron', randomId()) }, now);
  const events = () => lines.map((line) => JSON.parse(line) as Record<string, unknown>);
  return { job, run, events, waits, alerts };
}

const keysAt = async (time: string): Promise<string[]> =>
  (await env.BACKUPS.list({ prefix: `exports/v2/${time}` })).objects.map(({ key }) => key);

async function bytesAt(key: string): Promise<{ bytes: Uint8Array; sha256: string }> {
  const object = await env.BACKUPS.get(key);
  if (object === null) throw new Error('no object');
  const bytes = new Uint8Array(await object.arrayBuffer());
  const sha256 = await sha256HexOf(bytes);
  expect(object.customMetadata).toEqual({ sha256 });
  return { bytes, sha256 };
}

const Manifest = z.strictObject({
  format: z.literal(2),
  environment: z.string(),
  recipient: z.string(),
  takenAt: z.number(),
  migrations: z.array(z.string()),
  tables: z.array(
    z.strictObject({ name: z.string(), columns: z.array(z.string()), rows: z.number() }),
  ),
  parts: z.array(
    z.strictObject({ name: z.string(), sha256: z.string(), bytes: z.number(), rows: z.number() }),
  ),
});

/** The one backup of that time, its parts decrypted and checked against the manifest. */
async function open(time: string) {
  const keys = await keysAt(time);
  const manifestKey = keys.find((key) => key.endsWith('/manifest.json')) ?? '';
  const folder = manifestKey.slice(0, -'manifest.json'.length);
  const { bytes, sha256 } = await bytesAt(manifestKey);
  const manifest = Manifest.parse(JSON.parse(new TextDecoder().decode(bytes)));
  expect(keys.toSorted()).toEqual(
    [manifestKey, ...manifest.parts.map(({ name }) => `${folder}${name}`)].toSorted(),
  );
  const texts: string[] = [];
  for (const part of manifest.parts) {
    const stored = await bytesAt(`${folder}${part.name}`);
    expect(stored.sha256).toBe(part.sha256);
    expect(stored.bytes.length).toBe(part.bytes);
    const decrypter = new Decrypter();
    decrypter.addIdentity(identity);
    const text = await decrypter.decrypt(stored.bytes, 'text');
    expect(text.split('\n')).toHaveLength(part.rows + 1);
    texts.push(text);
  }
  const text = texts.join('');
  const lines = text
    .trimEnd()
    .split('\n')
    .map((line) => JSON.parse(line) as unknown);
  return { manifest, texts, text, lines, sha256 };
}

/** The tables' rows as the database holds them, and as the backup does. */
async function expectWhole({ manifest, lines }: Awaited<ReturnType<typeof open>>): Promise<number> {
  let next = 0;
  for (const table of manifest.tables) {
    const { results } = await env.DB.prepare(`SELECT * FROM ${table.name}`).all();
    const stored = results.map((row) => JSON.stringify(table.columns.map((name) => row[name])));
    const exported = lines.slice(next, next + table.rows).map((line) => JSON.stringify(line));
    expect(exported.toSorted()).toEqual(stored.toSorted());
    next += table.rows;
  }
  expect(lines).toHaveLength(next);
  return next;
}

describe('the nightly backup', () => {
  it('holds every included table, whole, and nothing that signs anyone in', async () => {
    const admin = await enrolledAdmin(fx);
    const student = await fx.account();
    await seedSession(fx.db, { personId: student.personId, role: 'student' });
    const { run, events, alerts } = setup();
    const takenAt = Date.UTC(2026, 0, 2, 0, 0, 7);
    await run(takenAt);

    const backup = await open('2026-01-02T00-00-07Z-');
    const { manifest, text, sha256 } = backup;
    expect(manifest).toMatchObject({
      environment: 'staging',
      takenAt,
      recipient: (await sha256Hex(recipient)).slice(0, 16),
    });
    expect(manifest.migrations[0]).toBe('0001_people.sql');
    expect(manifest.tables.map(({ name }) => name)).toEqual(
      INCLUDED_TABLES.map(({ name }) => name),
    );
    const rows = await expectWhole(backup);
    expect(text).toContain(student.loginCode);
    expect(text).toContain(admin.account.personId);

    const sessions = await env.DB.prepare('SELECT id_hash AS secret FROM sessions').all();
    const totp = await env.DB.prepare('SELECT ciphertext AS secret FROM mfa_totp').all();
    expect(sessions.results.length).toBeGreaterThan(0);
    expect(totp.results.length).toBeGreaterThan(0);
    for (const row of [...sessions.results, ...totp.results]) {
      expect(text).not.toContain(String(row['secret']));
    }
    expect(events()).toEqual([
      expect.objectContaining({ event: 'backup.written', level: 'info', rows, parts: 1, sha256 }),
    ]);
    expect(alerts).toEqual([]);
  });

  it('writes parts of a limited size, from small pages, and loses no row between them', async () => {
    for (let i = 0; i < 8; i += 1) await fx.account({ roles: ['teacher', 'parent'] });
    await setup({ maxPartBytes: 600, pageRows: 3 }).run(Date.UTC(2026, 0, 11));
    const backup = await open('2026-01-11T');
    expect(backup.texts.length).toBeGreaterThan(3);
    // Another test may have left a row that is longer by itself.
    const several = backup.texts.filter((text) => text.trimEnd().includes('\n'));
    expect(several.length).toBeGreaterThan(0);
    for (const text of several) {
      expect(new TextEncoder().encode(text).length).toBeLessThanOrEqual(600);
    }
    await expectWhole(backup);
  });

  it('gives a row longer than a part a part of its own', async () => {
    await fx.account({ fullName: 'x'.repeat(3_000) });
    await setup({ maxPartBytes: 2_000 }).run(Date.UTC(2026, 0, 12));
    const backup = await open('2026-01-12T');
    await expectWhole(backup);
    const long = backup.texts.filter((text) => text.length > 2_000);
    expect(long.map((text) => text.split('\n').length - 1)).toEqual([1]);
  });

  it('also encrypts to a classic key', async () => {
    const classic = await generateX25519Identity();
    const encrypt = createAgeEncryptor(await identityToRecipient(classic));
    const decrypter = new Decrypter();
    decrypter.addIdentity(classic);
    const opened = await decrypter.decrypt(await encrypt(new Uint8Array([1, 2])));
    expect(opened).toEqual(new Uint8Array([1, 2]));
  });

  it('stores only ciphertext, and a manifest that names nobody', async () => {
    const student = await fx.account();
    await setup().run(Date.UTC(2026, 0, 3));
    for (const key of await keysAt('2026-01-03T')) {
      const raw = (await (await env.BACKUPS.get(key))?.text()) ?? '';
      expect(raw.startsWith('age-encryption.org/v1\n')).toBe(!key.endsWith('manifest.json'));
      expect(raw).not.toContain(student.loginCode);
      expect(raw).not.toContain(student.personId);
    }
  });

  it('classifies every table and column of the migrated schema', async () => {
    const { results } = await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table'",
    ).all<{ name: string }>();
    const live = results
      .map(({ name }) => name)
      .filter((name) => !name.startsWith('sqlite_') && !name.startsWith('_cf_'));
    const listed = [...INCLUDED_TABLES.map(({ name }) => name), ...Object.keys(EXCLUDED_TABLES)];
    expect(live.toSorted()).toEqual(listed.toSorted());
    for (const { name, columns } of INCLUDED_TABLES) {
      const info = await env.DB.prepare(`SELECT * FROM pragma_table_xinfo('${name}')`).all<{
        name: string;
        hidden: number;
      }>();
      // A generated column cannot be inserted again, so a backup leaves it out: only this one exists.
      const generated = info.results.filter((column) => column.hidden !== 0);
      expect(generated.map((column) => column.name)).toEqual(
        name === 'people' ? ['search_key'] : [],
      );
      const stored = info.results.filter((column) => column.hidden === 0);
      expect(stored.map((column) => column.name)).toEqual([...columns]);
    }
  });

  /** The database, with something done before its nth read. */
  const interrupted = (at: (read: number) => boolean, act: () => Promise<unknown>) => {
    let reads = 0;
    const db: ExportDeps['db'] = {
      snapshot: async (statements) => {
        reads += 1;
        if (at(reads)) await act();
        return fx.db.snapshot(statements);
      },
    };
    return db;
  };
  const rename = (personId: string) =>
    env.DB.prepare('UPDATE people SET version = version + 1 WHERE id = ?').bind(personId).run();

  it('starts again in a new folder when something was written between two parts', async () => {
    const { personId } = await fx.account();
    // People are read first, so this write comes after their page: that attempt holds an old row.
    const db = interrupted(
      (read) => read === 5,
      () => rename(personId),
    );
    const { run, events, waits, alerts } = setup({ db });
    await run(Date.UTC(2026, 0, 4));
    const keys = await keysAt('2026-01-04T');
    const folders = new Set(keys.map((key) => key.slice(0, key.lastIndexOf('/'))));
    expect(folders.size).toBe(2);
    expect(keys.filter((key) => key.endsWith('manifest.json'))).toHaveLength(1);
    expect(waits).toEqual([RETRY_DELAYS_MS[0]]);
    expect(events()).toEqual([
      expect.objectContaining({
        event: 'backup.attempt_failed',
        level: 'warn',
        attempt: 1,
        errorName: 'BackupUnevenError',
      }),
      expect.objectContaining({ event: 'backup.written' }),
    ]);
    expect(alerts).toEqual([]);
  });

  it('gives up after three uneven attempts, writes no manifest, and tells the admins itself', async () => {
    const { personId } = await fx.account();
    const at = Date.UTC(2026, 0, 13);
    const { run, waits, alerts } = setup({
      db: interrupted(
        () => true,
        () => rename(personId),
      ),
    });
    await expect(run(at)).rejects.toMatchObject({ name: 'BackupUnevenError' });
    expect(waits).toEqual([...RETRY_DELAYS_MS]);
    expect(alerts).toEqual([at]);
    const keys = await keysAt('2026-01-13T');
    expect(keys.length).toBeGreaterThanOrEqual(3);
    expect(keys.filter((key) => key.endsWith('manifest.json'))).toEqual([]);
  });

  it('keeps the first error when the notice cannot be written either', async () => {
    const { run, events } = setup({
      encryption: null,
      alert: () => Promise.reject(new TypeError('D1 is down')),
    });
    await expect(run(Date.UTC(2026, 0, 14))).rejects.toMatchObject({ name: 'BackupKeyUnsetError' });
    expect(events()).toEqual([
      expect.objectContaining({ event: 'backup.alert_failed', errorName: 'TypeError' }),
    ]);
  });

  it('sees a real write to every included table, also one that adds no row', async () => {
    const ids = Array.from({ length: 8 }, () => randomId());
    const [person, guardian, section, slot, stay, other, closure, held] = ids.map(
      (id) => `'${id}'`,
    );
    const writes: readonly (readonly [IncludedTable, string])[] = [
      [
        'people',
        `INSERT INTO people (id, full_name, gender, status, created_at, updated_at) VALUES (${person}, 'Synthetic', 'male', 'active', 1, 1)`,
      ],
      [
        'people',
        `INSERT INTO people (id, full_name, gender, status, created_at, updated_at) VALUES (${guardian}, 'Synthetic', 'male', 'active', 1, 1)`,
      ],
      ['people', `UPDATE people SET version = version + 1 WHERE id = ${person}`],
      [
        'accounts',
        `INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at) VALUES (${person}, '00000001', 'x', 0, 'active', 1, 1)`,
      ],
      ['accounts', `UPDATE accounts SET version = version + 1 WHERE person_id = ${person}`],
      [
        'account_roles',
        `INSERT INTO account_roles (person_id, role) VALUES (${person}, 'student')`,
      ],
      ['account_roles', `DELETE FROM account_roles WHERE person_id = ${person}`],
      ['students', `INSERT INTO students (person_id, created_at) VALUES (${person}, 1)`],
      [
        'guardianships',
        `INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (${person}, ${guardian}, 1)`,
      ],
      [
        'sections',
        `INSERT INTO sections (id, name, gender, status, version, created_at, updated_at) VALUES (${section}, 'Synthetic', 'male', 'active', 1, 1, 1)`,
      ],
      ['sections', `UPDATE sections SET version = version + 1 WHERE id = ${section}`],
      [
        'section_schedule',
        `INSERT INTO section_schedule VALUES (${slot}, ${section}, 0, 960, 1050, '2027-01-01', NULL)`,
      ],
      [
        'section_schedule',
        `UPDATE section_schedule SET valid_to = '2027-02-01' WHERE id = ${slot}`,
      ],
      [
        'section_teachers',
        `INSERT INTO section_teachers (section_id, teacher_id, created_at) VALUES (${section}, ${guardian}, 1)`,
      ],
      [
        'enrollments',
        `INSERT INTO enrollments (id, student_id, section_id, starts_on, created_at) VALUES (${stay}, ${person}, ${section}, '2027-01-01', 1)`,
      ],
      [
        'enrollments',
        `UPDATE enrollments SET ends_on = '2027-02-01', ended_at = 1 WHERE id = ${stay}`,
      ],
      [
        'center_closures',
        `INSERT INTO center_closures VALUES (${closure}, '2027-01-01', '2027-01-02', 'Synthetic', 1)`,
      ],
      ['center_closures', `DELETE FROM center_closures WHERE id = ${closure}`],
      [
        'class_sessions',
        `INSERT INTO class_sessions VALUES (${held}, ${section}, '2027-01-03', 960, 1050, 'scheduled', 'cancelled', NULL, 1, 1)`,
      ],
      [
        'class_sessions',
        `UPDATE class_sessions SET status = 'open', version = version + 1 WHERE id = ${held}`,
      ],
      ['attendance', `INSERT INTO attendance VALUES (${held}, ${person}, 'absent', 1, 1)`],
      [
        'attendance',
        `UPDATE attendance SET status = 'late', version = version + 1 WHERE session_id = ${held}`,
      ],
      [
        'evaluations',
        `INSERT INTO evaluations VALUES (${held}, ${person}, 1, NULL, NULL, NULL, NULL, NULL, 1, 1)`,
      ],
      [
        'evaluations',
        `UPDATE evaluations SET tajweed = 2, version = version + 1 WHERE session_id = ${held}`,
      ],
      [
        'assignments',
        `INSERT INTO assignments VALUES (${closure}, ${person}, 'n1', 'iv', 'text', 1, NULL)`,
      ],
      ['assignments', `UPDATE assignments SET replaced_at = 2 WHERE id = ${closure}`],
      ['retired_login_codes', "INSERT INTO retired_login_codes (code) VALUES ('00000002')"],
      [
        'audit_log',
        `INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details) VALUES (1, NULL, 'account.created', 'person', ${person}, ${other}, '{}')`,
      ],
      [
        'audit_notice_marks',
        `INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at) VALUES (${person}, 1, 1)`,
      ],
      // The one ordinary write that leaves no audit entry, here within the same millisecond.
      [
        'audit_notice_marks',
        `UPDATE audit_notice_marks SET seen_audit_id = 2 WHERE person_id = ${person}`,
      ],
      [
        'center_settings',
        'INSERT OR REPLACE INTO center_settings (id, version, updated_at) VALUES (1, 900, 1)',
      ],
      ['center_settings', 'UPDATE center_settings SET version = 901'],
    ];
    expect(new Set(writes.map(([table]) => table))).toEqual(
      new Set(INCLUDED_TABLES.map(({ name }) => name)),
    );
    let before = (await readState(fx.db)).fingerprint;
    for (const [, statement] of writes) {
      await env.DB.prepare(statement).run();
      const { fingerprint } = await readState(fx.db);
      expect(fingerprint, statement).not.toBe(before);
      before = fingerprint;
    }
  });

  it('tells two audit logs of the same length apart by the newest entry', async () => {
    const newest = async (id: number) => {
      const db: ExportDeps['db'] = {
        snapshot: async (statements) =>
          Promise.all(
            statements.map(async ({ text }) =>
              text.endsWith('FROM audit_log')
                ? (
                    await env.DB.prepare(
                      text.replace('FROM audit_log', `FROM (SELECT ${id} AS id)`),
                    ).all()
                  ).results
                : [],
            ),
          ),
      };
      return (await readState(db)).fingerprint;
    };
    expect(await newest(7)).not.toBe(await newest(8));
  });

  it('reports a table it does not know, after writing the rest', async () => {
    await env.DB.prepare('CREATE TABLE zz_test_new (id TEXT) STRICT').run();
    await fx.account();
    try {
      const { run, events } = setup();
      await run(Date.UTC(2026, 0, 5));
      expect((await open('2026-01-05T')).manifest.parts).toHaveLength(1);
      expect(events()).toEqual([
        expect.objectContaining({ event: 'backup.written' }),
        expect.objectContaining({
          event: 'backup.incomplete',
          level: 'error',
          unclassifiedTables: ['zz_test_new'],
          changedTables: [],
          unrestorableValues: 0,
        }),
      ]);
    } finally {
      await env.DB.prepare('DROP TABLE zz_test_new').run();
    }
  });

  it('fails, tells the admins and writes nothing, without a key or with a malformed one', async () => {
    const at = Date.UTC(2026, 0, 9);
    const unset = setup({ encryption: null });
    await expect(unset.run(at)).rejects.toMatchObject({ name: 'BackupKeyUnsetError' });
    // Waiting would not bring a key.
    expect(unset.waits).toEqual([]);
    expect(unset.alerts).toEqual([at]);
    // A key is first used for the first part, so there must be a row.
    await fx.account();
    // One character changed: the key's own checksum catches a typing mistake.
    const typo = `${recipient.slice(0, -1)}${recipient.endsWith('q') ? 'p' : 'q'}`;
    await expect(setup({ encryption: encryptionTo(typo) }).run(at)).rejects.toThrow();
    expect(await keysAt('2026-01-09T')).toEqual([]);
  });

  it('fails when an object already exists', async () => {
    const taken = { ...store, putIfAbsent: async () => false };
    await expect(setup({ store: taken }).run(Date.UTC(2026, 0, 10))).rejects.toThrow(
      'already exists',
    );
  });

  it('copies nothing while the service is closed', async () => {
    const count = async () =>
      (await env.BACKUPS.list()).objects.filter(({ key }) => key.endsWith('manifest.json')).length;
    const before = await count();
    const sink = () => {};
    await createJobRunner([setup().job], { serviceMode: 'closed', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before);
    await createJobRunner([setup().job], { serviceMode: 'open', sink })({ cron: NIGHTLY_EXPORT });
    expect(await count()).toBe(before + 1);
  });
});
