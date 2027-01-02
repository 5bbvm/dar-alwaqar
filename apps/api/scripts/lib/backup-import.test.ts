// The backup importer against the real schema (T0.8c, D-110): a backup the export's own encoder wrote
// is decrypted in memory, parsed, imported and confirmed table by table; every malformed file is
// refused; a database holding foreign rows or other migrations is refused before any write; an
// interrupted import is completed by running it again. Synthetic data only.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Encrypter, generateX25519Identity, identityToRecipient } from 'age-encryption';
import { describe, expect, it, vi } from 'vitest';
import { INCLUDED_TABLES } from '../../src/modules/backup/model/format.ts';
import { createExportJob } from '../../src/modules/backup/service/export.ts';
import { createAgeEncryptor, decryptAge, keyFingerprint } from '../../src/platform/crypto/age.ts';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import { streamArchive } from '../../src/platform/storage/archive.ts';
import { encodeBackupV1 } from '../../src/testing/backup-v1.ts';
import { jobScope } from '../../src/testing/job-scope.ts';
import { fromFiles, openBackup, readArchive } from './backup-file.ts';
import {
  BackupFileError,
  checkBackupFor,
  checkTarget,
  chunks,
  compareAll,
  importBackup,
  knownMigrations,
  matches,
  parseBackup,
  readTable,
  tablesAt,
} from './backup-import.ts';
import { renderStatement } from './local-d1.ts';
import { type MaintenanceDb, RemoteError, type Row } from './maintenance-db.ts';
import { isBlocklistData } from './migrations.ts';
import { toRemote } from './remote-d1.ts';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'migrations');
const NAMES = readdirSync(MIGRATIONS)
  .filter((name) => name.endsWith('.sql') && !isBlocklistData(name))
  .sort();

/** The migration that added columns to people and accounts (T1.3a). */
const SHAPE = NAMES.indexOf('0010_people_accounts.sql');

/** A migrated database with D1's migrations table, as wrangler leaves it. */
function migrated(upTo = NAMES.length): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE)');
  for (const name of NAMES.slice(0, upTo)) {
    db.exec(readFileSync(join(MIGRATIONS, name), 'utf8'));
    db.prepare('INSERT INTO d1_migrations (name) VALUES (?)').run(name);
  }
  return db;
}

/** The operator commands' database interface over node:sqlite; `failAfter` breaks a later request. */
function asMaintenance(
  db: DatabaseSync,
  failAfter = Number.POSITIVE_INFINITY,
  bulk = { textBytes: 40_000, statements: 2 },
): MaintenanceDb & { requests: number } {
  const run = (statement: SqlStatement) =>
    db.prepare(statement.text).all(...(statement.params as (string | number | null)[])) as Row[];
  const handle = {
    requests: 0,
    bulk,
    confirmDelaysMs: [0],
    query: async (statement: SqlStatement) => run(statement),
    apply: async (statements: readonly SqlStatement[]) => {
      handle.requests += 1;
      if (handle.requests > failAfter)
        throw new RemoteError('The database request failed or timed out.');
      db.exec('BEGIN');
      try {
        for (const statement of statements) run(statement);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return handle;
}

const hex = (n: number) => n.toString(16).padStart(32, '0');
const NOW = 1_800_000_000_000;

/** A source database with every included table filled, including Arabic text and quotes. */
function source(people = 120, upTo = NAMES.length): DatabaseSync {
  const db = migrated(upTo);
  const run = (text: string, ...values: (string | number | null)[]) =>
    db.prepare(text).run(...values);
  for (let i = 1; i <= people; i += 1) {
    const id = hex(i);
    const erased = i % 10 === 0;
    run(
      'INSERT INTO people (id, full_name, gender, status, created_at, updated_at, erased_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      erased ? null : `طالب "تجريبي" ${i} — O'Neil \\ ${'ا'.repeat(i % 7)}`,
      erased ? null : i % 2 === 0 ? 'male' : 'female',
      erased ? 'anonymised' : 'active',
      NOW + i,
      NOW + i,
      erased ? NOW + 10 * i : null,
    );
    if (erased) continue;
    run(
      'INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      id,
      String(30_000_000 + i),
      `$argon2id$synthetic-${i}`,
      i % 3 === 0 ? 1 : 0,
      'active',
      NOW,
      NOW,
    );
    run(
      'INSERT INTO account_roles (person_id, role) VALUES (?, ?)',
      id,
      i % 5 === 0 ? 'admin' : 'student',
    );
    if (i % 4 === 0) run('INSERT INTO account_roles (person_id, role) VALUES (?, ?)', id, 'parent');
  }
  run('INSERT INTO retired_login_codes (code) VALUES (?)', '29999999');
  for (let i = 1; i <= 700; i += 1) {
    run(
      'INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details) VALUES (?, NULL, ?, ?, ?, ?, ?)',
      NOW + i,
      'account.created',
      'person',
      hex((i % people) + 1),
      hex(10_000 + i),
      '{"roles":["student"],"mustChangePassword":true}',
    );
  }
  run(
    'INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at) VALUES (?, ?, ?)',
    hex(5),
    650,
    NOW,
  );
  if (upTo <= NAMES.indexOf('0009_center_settings.sql')) return db;
  run(
    'INSERT INTO center_settings (id, contact_phone, group_link, version, updated_at) VALUES (1, ?, ?, 3, ?)',
    '+962000000000',
    'https://example.com/group',
    NOW,
  );
  if (upTo <= SHAPE) return db;
  run('UPDATE people SET version = 7 WHERE id = ?', hex(1));
  run('UPDATE accounts SET version = 2, temporary_password_expires_at = ?', NOW);
  if (upTo <= NAMES.indexOf('0011_students.sql')) return db;
  run('INSERT INTO students (person_id, created_at) VALUES (?, ?)', hex(3), NOW);
  if (upTo <= NAMES.indexOf('0012_guardianships.sql')) return db;
  for (const guardian of [1, 2]) {
    run(
      'INSERT INTO guardianships (student_id, guardian_id, created_at) VALUES (?, ?, ?)',
      hex(3),
      hex(guardian),
      NOW,
    );
  }
  if (upTo <= NAMES.indexOf('0013_sections.sql')) return db;
  const section = 'INSERT INTO sections VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)';
  run(
    section,
    hex(11),
    'Synthetic Section',
    'male',
    'https://example.com/g',
    'active',
    3,
    1,
    NOW,
    null,
  );
  run(section, hex(12), 'Synthetic Section', 'female', null, 'archived', 2, 1, NOW, NOW);
  // An edit: the same hours before a day and from it on, so the overlap trigger sees them together.
  const slot = 'INSERT INTO section_schedule VALUES (?, ?, 0, 960, 1050, ?, ?)';
  run(slot, hex(21), hex(11), '2027-01-01', '2027-02-01');
  run(slot, hex(20), hex(11), '2027-02-01', null);
  run('INSERT INTO section_teachers VALUES (?, ?, ?)', hex(11), hex(1), NOW);
  if (upTo <= NAMES.indexOf('0014_enrollments.sql')) return db;
  // A stay that ended, a mistake of no days, and an open one; the open one comes first by ID.
  const stay = 'INSERT INTO enrollments VALUES (?, ?, ?, ?, ?, ?, ?)';
  run(stay, hex(32), hex(3), hex(12), '2027-01-01', '2027-02-01', 1, NOW);
  run(stay, hex(31), hex(3), hex(12), '2027-02-01', '2027-02-01', 1, NOW);
  run(stay, hex(30), hex(3), hex(11), '2027-02-01', null, 1, null);
  if (upTo <= NAMES.indexOf('0016_calendar.sql')) return db;
  const closure = 'INSERT INTO center_closures VALUES (?, ?, ?, ?, ?)';
  run(closure, hex(41), '2027-03-09', '2027-03-12', 'Synthetic closure', 1);
  run(closure, hex(40), '2027-01-17', '2027-01-17', 'Synthetic day', NOW);
  const session = 'INSERT INTO class_sessions VALUES (?, ?, ?, 960, 1050, ?, ?, ?, ?, 1)';
  run(session, hex(52), hex(11), '2027-01-03', 'scheduled', 'cancelled', null, 1);
  run(session, hex(51), hex(11), '2027-01-09', 'extra', 'open', null, 1);
  run(session, hex(50), hex(11), '2027-01-10', 'scheduled', 'submitted', NOW, 2);
  if (upTo <= NAMES.indexOf('0017_attendance.sql')) return db;
  // Marks on the last day of a stay that ended, and during the open one.
  run(session, hex(54), hex(12), '2027-01-31', 'scheduled', 'submitted', NOW, 1);
  run('INSERT INTO attendance VALUES (?, ?, ?, 1, ?)', hex(54), hex(3), 'absent', NOW);
  run(session, hex(53), hex(11), '2027-02-07', 'scheduled', 'submitted', NOW, 1);
  run('INSERT INTO attendance VALUES (?, ?, ?, 2, ?)', hex(53), hex(3), 'late', NOW);
  if (upTo <= NAMES.indexOf('0018_evaluations.sql')) return db;
  // One with a note, still sealed, and one with a grade only; an assignment that was replaced, and the current one.
  run(session, hex(55), hex(11), '2027-02-14', 'scheduled', 'submitted', NOW, 1);
  run('INSERT INTO attendance VALUES (?, ?, ?, 1, ?)', hex(55), hex(3), 'present', NOW);
  const evaluation = 'INSERT INTO evaluations VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)';
  run(evaluation, hex(55), hex(3), null, null, 'n1', 'c3ludGhldGlj', 'c2VhbGVk', 1, NOW);
  run(evaluation, hex(53), hex(3), 1, 4, null, null, null, 2, NOW);
  const assignment = 'INSERT INTO assignments VALUES (?, ?, ?, ?, ?, ?, ?)';
  run(assignment, hex(62), hex(3), 'n1', 'c3ludGhldGlj', 'b2xk', NOW, NOW + 1);
  run(assignment, hex(61), hex(3), 'n2', 'c3ludGhldGlj', 'bmV3', NOW + 1, null);
  return db;
}

/** What the export writes for a database: the module's own encoder over every included table. */
function exportOf(db: DatabaseSync, environment = 'staging'): string {
  return encodeBackupV1({
    environment,
    takenAt: NOW,
    migrations: (db.prepare('SELECT name FROM d1_migrations ORDER BY id').all() as Row[]).map(
      (row) => String(row['name']),
    ),
    tables: INCLUDED_TABLES.filter(
      ({ name }) =>
        db.prepare('SELECT 1 FROM sqlite_master WHERE name = ?').get(name) !== undefined,
    ).map((table) => {
      const stored = db.prepare(`SELECT name FROM pragma_table_info('${table.name}')`).all();
      const columns = table.columns.filter((name) => stored.some((row) => row['name'] === name));
      return {
        name: table.name,
        columns,
        rows: db.prepare(`SELECT ${columns.join(', ')} FROM ${table.name}`).all() as Row[],
      };
    }),
  });
}

const tableRows = (db: DatabaseSync, name: string) =>
  db
    .prepare(`SELECT * FROM ${name}`)
    .all()
    .map((row) => JSON.stringify(row))
    .sort();

describe('the importer’s copy of the table list', () => {
  it('equals the backup module’s, in the same insert order and with the same columns', () => {
    expect(tablesAt(NAMES).map(({ name, columns }) => ({ name, columns }))).toEqual(
      INCLUDED_TABLES.map(({ name, columns }) => ({ name, columns: [...columns] })),
    );
  });
});

describe('a backup round trip', () => {
  it('decrypts in memory, imports into an empty database and confirms every row', async () => {
    const from = source();
    const identity = await generateX25519Identity();
    const encrypter = new Encrypter();
    encrypter.addRecipient(await identityToRecipient(identity));
    const ciphertext = await encrypter.encrypt(exportOf(from));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(
      await decryptAge(ciphertext, identity),
    );

    const backup = parseBackup(text);
    expect(backup.environment).toBe('staging');
    expect(backup.migrations).toEqual(NAMES);
    const target = asMaintenance(migrated());
    expect(await checkTarget(target, backup)).toEqual({ present: 0 });
    const result = await importBackup(target, backup);
    expect(result.confirmed).toBe(true);
    expect(result.problem).toBeUndefined();
    expect(await checkTarget(target, backup)).toEqual({ present: backup.rowCount });
  });

  it('leaves the target identical to the source, table by table', async () => {
    const from = source(30);
    const to = migrated();
    await importBackup(asMaintenance(to), parseBackup(exportOf(from)));
    for (const { name } of tablesAt(NAMES))
      expect(tableRows(to, name)).toEqual(tableRows(from, name));
    // AUTOINCREMENT continues after the restored IDs, so a new entry never reuses one.
    to.prepare(
      "INSERT INTO audit_log (occurred_at, actor_id, action, subject_type, subject_id, request_id, details) VALUES (1, NULL, 'account.created', 'person', ?, ?, '{}')",
    ).run(hex(1), hex(99_999));
    expect(to.prepare('SELECT MAX(id) AS id FROM audit_log').get()?.['id']).toBe(701);
  });

  it('imports a backup made before a table existed, into a database at the same migrations', async () => {
    const before = NAMES.indexOf('0009_center_settings.sql');
    const backup = parseBackup(exportOf(source(12, before)));
    expect(backup.tables.map(({ name }) => name)).not.toContain('center_settings');
    const target = asMaintenance(migrated(before));
    await checkTarget(target, backup);
    expect((await importBackup(target, backup)).confirmed).toBe(true);
  });

  it('imports a backup made before columns were added, into a database at the same migrations', async () => {
    const from = source(12, SHAPE);
    const backup = parseBackup(exportOf(from));
    const to = migrated(SHAPE);
    await checkTarget(asMaintenance(to), backup);
    expect((await importBackup(asMaintenance(to), backup)).confirmed).toBe(true);
    for (const name of ['people', 'accounts'])
      expect(tableRows(to, name)).toEqual(tableRows(from, name));
    // The newer migrations then fill the new columns, as a restore does.
    to.exec(readFileSync(join(MIGRATIONS, NAMES[SHAPE] ?? ''), 'utf8'));
    expect(to.prepare('SELECT DISTINCT version FROM people').all()).toEqual([{ version: 1 }]);
  });

  it('leaves out a computed column that a backup of the time between holds', async () => {
    const from = source(12);
    const text = encodeBackupV1({
      environment: 'staging',
      takenAt: NOW,
      migrations: NAMES,
      tables: tablesAt(NAMES).map(({ name }) => {
        const rows = from.prepare(`SELECT * FROM ${name}`).all() as Row[];
        return { name, columns: Object.keys(rows[0] ?? {}), rows };
      }),
    });
    expect(text).toContain('search_key');
    const to = migrated();
    expect((await importBackup(asMaintenance(to), parseBackup(text))).confirmed).toBe(true);
    expect(tableRows(to, 'people')).toEqual(tableRows(from, 'people'));
  });

  it('names a later table the file lacks, and imports the rest into a database that has it', async () => {
    const from = source(12);
    from.exec('DROP TABLE center_settings');
    const backup = parseBackup(exportOf(from));
    expect(backup.absentTables).toEqual(['center_settings']);
    const to = migrated();
    const target = asMaintenance(to);
    await checkTarget(target, backup);
    expect((await importBackup(target, backup)).confirmed).toBe(true);
    expect(tableRows(to, 'center_settings')).toEqual([]);
    // Rows the backup does not hold are still foreign.
    to.exec('INSERT INTO center_settings VALUES (1, NULL, NULL, 1, 1)');
    await expect(checkTarget(target, backup)).rejects.toThrow('center_settings');
  });

  it('finds no table absent from a whole backup', () => {
    expect(parseBackup(exportOf(source(12))).absentTables).toEqual([]);
  });

  it('refuses a wrong private key and a damaged file', async () => {
    const identity = await generateX25519Identity();
    const encrypter = new Encrypter();
    encrypter.addRecipient(await identityToRecipient(identity));
    const ciphertext = await encrypter.encrypt('x\n');
    await expect(decryptAge(ciphertext, await generateX25519Identity())).rejects.toThrow();
    const damaged = Uint8Array.from(ciphertext);
    damaged[damaged.length - 5] = (damaged[damaged.length - 5] ?? 0) ^ 1;
    await expect(decryptAge(damaged, identity)).rejects.toThrow();
    await expect(decryptAge(ciphertext, 'AGE-PLUGIN-X')).rejects.toThrow('not an age private key');
  });
});

describe('the export’s own parts (format 2)', () => {
  /** The export over a source database, its objects kept in memory. */
  async function exported(from: DatabaseSync, recipient: string, maxPartBytes: number) {
    const objects = new Map<string, Uint8Array>();
    const { scope } = jobScope();
    await createExportJob({
      db: {
        snapshot: async (statements) =>
          statements.map(
            ({ text, params }) =>
              from.prepare(text).all(...(params as (string | number | null)[])) as Row[],
          ),
      },
      store: {
        putIfAbsent: async (key, body) => {
          objects.set(key.slice(key.lastIndexOf('/') + 1), body as Uint8Array);
          return true;
        },
        listKeys: async () => [],
      },
      environment: 'staging',
      encryption: {
        encrypt: createAgeEncryptor(recipient),
        fingerprint: () => keyFingerprint(recipient),
      },
      alert: async () => {},
      maxPartBytes,
      pageRows: 100,
    }).run(scope, NOW);
    return objects;
  }

  it('come back from the downloaded archive, row for row', async () => {
    const from = source();
    const identity = await generateX25519Identity();
    const objects = await exported(from, await identityToRecipient(identity), 20_000);
    expect(objects.size).toBeGreaterThan(5);
    // workerd's stream, which only adds the length.
    vi.stubGlobal(
      'FixedLengthStream',
      class extends TransformStream {
        constructor(_length: number) {
          super();
        }
      },
    );
    const files = [...objects].sort(([a], [b]) => (a < b ? -1 : 1));
    const archive = streamArchive(
      files.map(([name, bytes]) => ({
        name,
        size: bytes.length,
        open: async () => new Blob([Uint8Array.from(bytes)]).stream(),
      })),
      NOW,
      () => {},
    );
    const file = fromFiles(readArchive(new Uint8Array(await new Response(archive).arrayBuffer())));
    vi.unstubAllGlobals();
    const backup = await openBackup(file, identity);
    expect(backup).toMatchObject({ environment: 'staging', takenAt: NOW, absentTables: [] });
    const to = migrated();
    await checkTarget(asMaintenance(to), backup);
    expect((await importBackup(asMaintenance(to), backup)).confirmed).toBe(true);
    for (const { name } of tablesAt(NAMES))
      expect(tableRows(to, name)).toEqual(tableRows(from, name));
  });
});

describe('parseBackup refuses what the export could not have written', () => {
  const good = exportOf(source(12));
  const lines = good.split('\n');
  const header = JSON.parse(lines[0] ?? '') as Record<string, unknown>;
  const tablesOf = (h: Record<string, unknown>) => h['tables'] as { name: string; rows: number }[];
  const withHeader = (change: (h: Record<string, unknown>) => void) => {
    const copy = structuredClone(header);
    change(copy);
    return [JSON.stringify(copy), ...lines.slice(1)].join('\n');
  };
  const withLine = (index: number, line: string) =>
    lines.map((value, i) => (i === index ? line : value)).join('\n');

  it('accepts the file as written, and columns in another order', () => {
    expect(parseBackup(good).rowCount).toBeGreaterThan(0);
    const reordered = withHeader((h) => {
      const tables = h['tables'] as { name: string; columns: string[] }[];
      const codes = tables.findIndex(({ name }) => name === 'retired_login_codes');
      tables[codes] = { ...tables[codes], columns: ['code'] } as never;
    });
    expect(parseBackup(reordered).rowCount).toBe(parseBackup(good).rowCount);
  });

  it.each([
    ['a cut file (no end line)', `${lines.slice(0, -2).join('\n')}\n`, 'cut or padded'],
    ['no final new line', good.slice(0, -1), 'does not end with a new line'],
    ['a line after the end', `${good}{}\n`, 'cut or padded'],
    [
      'another format',
      withHeader((h) => {
        h['format'] = 2;
      }),
      'not format version 1',
    ],
    [
      'an extra header key',
      withHeader((h) => {
        h['x'] = 1;
      }),
      'not a version 1 backup header',
    ],
    [
      'a strange environment',
      withHeader((h) => {
        h['environment'] = 'Prod uction';
      }),
      'no valid environment',
    ],
    [
      'unsorted migrations',
      withHeader((h) => {
        h['migrations'] = [...NAMES].reverse();
      }),
      'no valid migrations',
    ],
    [
      'a missing table',
      withHeader((h) => {
        h['tables'] = tablesOf(h).filter(({ name }) => name !== 'account_roles');
      }),
      'tables of its migrations',
    ],
    [
      'tables out of order',
      withHeader((h) => {
        (h['tables'] as unknown[]).reverse();
      }),
      'in its place',
    ],
    [
      'an unknown column',
      withHeader((h) => {
        ((h['tables'] as { columns: string[] }[])[0] as { columns: string[] }).columns[1] = 'phone';
      }),
      'differ from its migrations',
    ],
    [
      'a wrong count',
      withHeader((h) => {
        for (const table of tablesOf(h)) if (table.name === 'account_roles') table.rows += 1;
      }),
      'cut or padded',
    ],
    [
      'an end line with another total',
      withLine(lines.length - 2, '{"end":true,"rows":1}'),
      'end line',
    ],
    ['a row that is not JSON', withLine(1, '['), 'not valid JSON'],
    ['a row with a missing value', withLine(1, '["a"]'), 'not a valid people row'],
    [
      'a fraction',
      withLine(1, JSON.stringify([hex(1), 'x', 'male', 'active', 1.5, 1, null])),
      'not a valid people row',
    ],
    [
      'a NUL',
      withLine(1, JSON.stringify([hex(1), 'a\u0000', 'male', 'active', 1, 1, null])),
      'not a valid people row',
    ],
    [
      'an object value',
      withLine(1, JSON.stringify([hex(1), {}, 'male', 'active', 1, 1, null])),
      'not a valid people row',
    ],
    ['a repeated primary key', withLine(2, lines[1] ?? ''), 'repeats a primary key'],
  ])('refuses %s', (_label, text, message) => {
    expect(() => parseBackup(text)).toThrow(BackupFileError);
    expect(() => parseBackup(text)).toThrow(message);
  });
});

describe('text of every kind', () => {
  it('comes back as it was, over the local path and the remote one', async () => {
    const texts = [
      '\n',
      '\t',
      '\u0001',
      '\u007f',
      '\u0085',
      '\u009f',
      '\u2028',
      '{"a":1}',
      '12',
      'null',
      '?',
      "'",
    ];
    const rows = texts.map((text, index) => [String(index), `a${text}b`]);
    for (const render of [
      (statement: SqlStatement) => ({ sql: renderStatement(statement), params: [] as string[] }),
      toRemote,
    ]) {
      const db = new DatabaseSync(':memory:');
      db.exec('CREATE TABLE t (id TEXT PRIMARY KEY, text TEXT) STRICT');
      for (const chunk of chunks(rows, 60)) {
        const { sql: text, params } = render(
          sql`INSERT INTO t SELECT e.value ->> 0, e.value ->> 1 FROM json_each(${chunk}) AS e`,
        );
        db.prepare(text).run(...params);
      }
      const stored = db.prepare('SELECT id, text FROM t').all() as Row[];
      expect(new Map(stored.map((row) => [row['id'], row['text']]))).toEqual(
        new Map(rows as [string, string][]),
      );
    }
  });
});

describe('chunks', () => {
  it('fills each text up to the limit in bytes, keeps the order, and sends a longer row alone', () => {
    const rows = ['أ', 'ب', 'ت', 'x'.repeat(60), 'ث'].map((text) => [text]);
    const texts = [...chunks(rows, 16)];
    // Two bytes a letter: ["أ"] is six bytes, so two of them fill 16 with the brackets and commas.
    expect(texts.map((text) => JSON.parse(text).length)).toEqual([2, 1, 1, 1]);
    expect(texts.flatMap((text) => JSON.parse(text))).toEqual(rows);
    for (const text of texts.filter((_, index) => index !== 2)) {
      expect(Buffer.byteLength(text)).toBeLessThanOrEqual(16);
    }
    expect([...chunks([], 16)]).toEqual([]);
  });
});

describe('the target checks', () => {
  const backup = parseBackup(exportOf(source(20)));

  it('refuses a database at other migrations, before any write', async () => {
    const target = asMaintenance(migrated(NAMES.length - 1));
    await expect(checkTarget(target, backup)).rejects.toThrow("differ from the backup's");
    expect(target.requests).toBe(0);
  });

  it('refuses a database holding a row the backup does not, or a changed one', async () => {
    const extra = migrated();
    extra.prepare('INSERT INTO retired_login_codes (code) VALUES (?)').run('12345678');
    await expect(checkTarget(asMaintenance(extra), backup)).rejects.toThrow('retired_login_codes');

    const changed = migrated();
    await importBackup(asMaintenance(changed), backup);
    changed.prepare("UPDATE accounts SET status = 'disabled' WHERE person_id = ?").run(hex(1));
    await expect(checkTarget(asMaintenance(changed), backup)).rejects.toThrow('accounts');
  });

  it('writes nothing twice: every table takes the same rows again without a refusal', async () => {
    const db = migrated();
    await importBackup(asMaintenance(db), backup);
    // One request per table, so a refused one cannot hide behind another table's.
    for (const [index, spec] of tablesAt(NAMES).entries()) {
      const rows = backup.tables[index]?.rows ?? [];
      const [again] = [...chunks(rows, 10_000_000)];
      if (again !== undefined) await asMaintenance(db).apply([spec.insert(again)]);
    }
    expect(await checkTarget(asMaintenance(db), backup)).toEqual({ present: backup.rowCount });
  });

  it('completes an interrupted import when run again', async () => {
    const to = migrated();
    const first = await importBackup(
      asMaintenance(to, 3, { textBytes: 1_000, statements: 1 }),
      backup,
    );
    expect(first.confirmed).toBe(false);
    expect(first.problem).toBe('The database request failed or timed out.');
    expect(first.differences.some((table) => table.missing > 0)).toBe(true);
    const check = await checkTarget(asMaintenance(to), backup);
    expect(check.present).toBeGreaterThan(0);
    expect(check.present).toBeLessThan(backup.rowCount);
    expect((await importBackup(asMaintenance(to), backup)).confirmed).toBe(true);
    expect(await checkTarget(asMaintenance(to), backup)).toEqual({ present: backup.rowCount });
  });

  it('reads tables a page at a time, including the composite key', async () => {
    const from = source(60);
    const db = asMaintenance(from);
    for (const spec of tablesAt(NAMES)) {
      expect(await readTable(db, spec, 7)).toEqual(await readTable(db, spec, 100_000));
    }
    expect(matches(await compareAll(db, parseBackup(exportOf(from))))).toBe(true);
  });

  it('knows an export only when its migrations begin the checkout’s', () => {
    expect(knownMigrations(NAMES.slice(0, 3), NAMES)).toBe(true);
    expect(knownMigrations(NAMES, NAMES)).toBe(true);
    expect(knownMigrations([...NAMES, '9999_future.sql'], NAMES)).toBe(false);
    expect(knownMigrations(['0001_other.sql'], NAMES)).toBe(false);
  });
});

describe('checkBackupFor', () => {
  const staging = parseBackup(exportOf(source(6)));
  const production = parseBackup(exportOf(source(6), 'production'));
  const HASH = 'ab'.repeat(32);
  const ok = {
    backup: staging,
    sha256: HASH,
    recordedSha256: HASH,
    remote: 'staging',
    checkout: NAMES,
  };

  it('accepts the recorded file for its own environment, and staging locally', () => {
    expect(() => checkBackupFor(ok)).not.toThrow();
    expect(() => checkBackupFor({ ...ok, remote: undefined })).not.toThrow();
    expect(() => checkBackupFor({ ...ok, backup: production, remote: 'production' })).not.toThrow();
  });

  it.each([
    ['another file', { sha256: 'cd'.repeat(32) }, 'not the recorded one'],
    ['a recorded hash that is not one', { recordedSha256: HASH.toUpperCase() }, '64 lowercase hex'],
    ['another environment', { remote: 'production' }, 'cannot go to production'],
    [
      'a production backup locally',
      { backup: production, remote: undefined },
      'only with --remote production',
    ],
    ['unknown migrations', { checkout: NAMES.slice(0, 2) }, 'does not have'],
  ])('refuses %s', (_label, overrides, message) => {
    expect(() => checkBackupFor({ ...ok, ...overrides })).toThrow(message);
  });
});
