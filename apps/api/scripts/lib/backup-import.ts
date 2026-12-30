// The backup importer's logic (T0.8c, D-110; maintainer's answers A and E): reads a decrypted version 1
// backup (`modules/backup/model/format.ts`), checks it line by line, and loads it into a database that
// holds no row the backup does not, then compares every table row by row. Running it again completes an
// interrupted import: each insert is guarded by its primary key. Maintenance tooling, not request code:
// it may not import the backup module (D-084), so the table list is copied here, and its test compares
// the copy with the module's.
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import { type MaintenanceDb, RemoteError, type Row } from './maintenance-db.ts';

export type Value = string | number | null;

export class BackupFileError extends Error {
  override readonly name = 'BackupFileError';
}

interface TableSpec {
  readonly name: string;
  /** The migration that created the table; an older backup does not hold it. Absent: since the first export. */
  readonly since?: string;
  /**
   * A table whose columns changed has one entry per shape: `before` the migration that changed it, and
   * `from` that migration on.
   */
  readonly before?: string;
  readonly from?: string;
  readonly columns: readonly string[];
  /** Columns the database computes: a backup made between a migration and the deploy may hold them. */
  readonly computed?: readonly string[];
  /** Positions of the primary key's columns in `columns`. */
  readonly key: readonly number[];
  /** Inserts one row unless a row with its primary key exists (ON CONFLICT would trip audit_log's trigger). */
  readonly insert: (row: readonly Value[]) => SqlStatement;
  /** The next page of rows in primary-key order, after the key `after` (null for the first page). */
  readonly page: (after: readonly Value[] | null, limit: number) => SqlStatement;
}

const v = (row: readonly Value[], index: number): Value => row[index] ?? null;

/** The tables of format version 1, parents before children: the order a restore inserts in. */
export const BACKUP_TABLES: readonly TableSpec[] = [
  {
    name: 'people',
    before: '0010_people_accounts.sql',
    columns: ['id', 'full_name', 'gender', 'status', 'created_at', 'updated_at', 'erased_at'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at, erased_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)} WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at FROM people ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at FROM people WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'people',
    from: '0010_people_accounts.sql',
    computed: ['search_key'],
    columns: [
      'id',
      'full_name',
      'gender',
      'status',
      'created_at',
      'updated_at',
      'erased_at',
      'version',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO people (id, full_name, gender, status, created_at, updated_at, erased_at, version) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)}, ${v(r, 7)} WHERE NOT EXISTS (SELECT 1 FROM people WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at, version FROM people ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at, version FROM people WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'accounts',
    before: '0010_people_accounts.sql',
    columns: [
      'person_id',
      'login_code',
      'password_hash',
      'must_change_password',
      'status',
      'created_at',
      'updated_at',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)} WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE person_id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT person_id, login_code, password_hash, must_change_password, status, created_at, updated_at FROM accounts ORDER BY person_id LIMIT ${limit}`
        : sql`SELECT person_id, login_code, password_hash, must_change_password, status, created_at, updated_at FROM accounts WHERE person_id > ${v(after, 0)} ORDER BY person_id LIMIT ${limit}`,
  },
  {
    name: 'accounts',
    from: '0010_people_accounts.sql',
    columns: [
      'person_id',
      'login_code',
      'password_hash',
      'must_change_password',
      'status',
      'created_at',
      'updated_at',
      'temporary_password_expires_at',
      'version',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO accounts (person_id, login_code, password_hash, must_change_password, status, created_at, updated_at, temporary_password_expires_at, version) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)}, ${v(r, 7)}, ${v(r, 8)} WHERE NOT EXISTS (SELECT 1 FROM accounts WHERE person_id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT person_id, login_code, password_hash, must_change_password, status, created_at, updated_at, temporary_password_expires_at, version FROM accounts ORDER BY person_id LIMIT ${limit}`
        : sql`SELECT person_id, login_code, password_hash, must_change_password, status, created_at, updated_at, temporary_password_expires_at, version FROM accounts WHERE person_id > ${v(after, 0)} ORDER BY person_id LIMIT ${limit}`,
  },
  {
    name: 'students',
    since: '0011_students.sql',
    columns: ['person_id', 'created_at'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO students (person_id, created_at) SELECT ${v(r, 0)}, ${v(r, 1)} WHERE NOT EXISTS (SELECT 1 FROM students WHERE person_id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT person_id, created_at FROM students ORDER BY person_id LIMIT ${limit}`
        : sql`SELECT person_id, created_at FROM students WHERE person_id > ${v(after, 0)} ORDER BY person_id LIMIT ${limit}`,
  },
  {
    name: 'guardianships',
    since: '0012_guardianships.sql',
    columns: ['student_id', 'guardian_id', 'created_at'],
    key: [0, 1],
    insert: (r) =>
      sql`INSERT INTO guardianships (student_id, guardian_id, created_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)} WHERE NOT EXISTS (SELECT 1 FROM guardianships WHERE student_id = ${v(r, 0)} AND guardian_id = ${v(r, 1)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT student_id, guardian_id, created_at FROM guardianships ORDER BY student_id, guardian_id LIMIT ${limit}`
        : sql`SELECT student_id, guardian_id, created_at FROM guardianships WHERE (student_id, guardian_id) > (${v(after, 0)}, ${v(after, 1)}) ORDER BY student_id, guardian_id LIMIT ${limit}`,
  },
  {
    name: 'sections',
    since: '0013_sections.sql',
    columns: [
      'id',
      'name',
      'gender',
      'group_link',
      'status',
      'version',
      'created_at',
      'updated_at',
      'archived_at',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO sections (id, name, gender, group_link, status, version, created_at, updated_at, archived_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)}, ${v(r, 7)}, ${v(r, 8)} WHERE NOT EXISTS (SELECT 1 FROM sections WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, name, gender, group_link, status, version, created_at, updated_at, archived_at FROM sections ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, name, gender, group_link, status, version, created_at, updated_at, archived_at FROM sections WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'section_schedule',
    since: '0013_sections.sql',
    columns: [
      'id',
      'section_id',
      'weekday',
      'starts_minute',
      'ends_minute',
      'valid_from',
      'valid_to',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO section_schedule (id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)} WHERE NOT EXISTS (SELECT 1 FROM section_schedule WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to FROM section_schedule ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, section_id, weekday, starts_minute, ends_minute, valid_from, valid_to FROM section_schedule WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'section_teachers',
    since: '0013_sections.sql',
    columns: ['section_id', 'teacher_id', 'created_at'],
    key: [0, 1],
    insert: (r) =>
      sql`INSERT INTO section_teachers (section_id, teacher_id, created_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)} WHERE NOT EXISTS (SELECT 1 FROM section_teachers WHERE section_id = ${v(r, 0)} AND teacher_id = ${v(r, 1)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT section_id, teacher_id, created_at FROM section_teachers ORDER BY section_id, teacher_id LIMIT ${limit}`
        : sql`SELECT section_id, teacher_id, created_at FROM section_teachers WHERE (section_id, teacher_id) > (${v(after, 0)}, ${v(after, 1)}) ORDER BY section_id, teacher_id LIMIT ${limit}`,
  },
  {
    name: 'enrollments',
    since: '0014_enrollments.sql',
    columns: ['id', 'student_id', 'section_id', 'starts_on', 'ends_on', 'created_at', 'ended_at'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO enrollments (id, student_id, section_id, starts_on, ends_on, created_at, ended_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)} WHERE NOT EXISTS (SELECT 1 FROM enrollments WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, student_id, section_id, starts_on, ends_on, created_at, ended_at FROM enrollments ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, student_id, section_id, starts_on, ends_on, created_at, ended_at FROM enrollments WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'account_roles',
    columns: ['person_id', 'role'],
    key: [0, 1],
    insert: (r) =>
      sql`INSERT INTO account_roles (person_id, role) SELECT ${v(r, 0)}, ${v(r, 1)} WHERE NOT EXISTS (SELECT 1 FROM account_roles WHERE person_id = ${v(r, 0)} AND role = ${v(r, 1)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT person_id, role FROM account_roles ORDER BY person_id, role LIMIT ${limit}`
        : sql`SELECT person_id, role FROM account_roles WHERE (person_id, role) > (${v(after, 0)}, ${v(after, 1)}) ORDER BY person_id, role LIMIT ${limit}`,
  },
  {
    name: 'retired_login_codes',
    columns: ['code'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO retired_login_codes (code) SELECT ${v(r, 0)} WHERE NOT EXISTS (SELECT 1 FROM retired_login_codes WHERE code = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT code FROM retired_login_codes ORDER BY code LIMIT ${limit}`
        : sql`SELECT code FROM retired_login_codes WHERE code > ${v(after, 0)} ORDER BY code LIMIT ${limit}`,
  },
  {
    name: 'audit_log',
    columns: [
      'id',
      'occurred_at',
      'actor_id',
      'action',
      'subject_type',
      'subject_id',
      'request_id',
      'details',
    ],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO audit_log (id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)}, ${v(r, 5)}, ${v(r, 6)}, ${v(r, 7)} WHERE NOT EXISTS (SELECT 1 FROM audit_log WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details FROM audit_log ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, occurred_at, actor_id, action, subject_type, subject_id, request_id, details FROM audit_log WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
  {
    name: 'audit_notice_marks',
    columns: ['person_id', 'seen_audit_id', 'updated_at'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO audit_notice_marks (person_id, seen_audit_id, updated_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)} WHERE NOT EXISTS (SELECT 1 FROM audit_notice_marks WHERE person_id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT person_id, seen_audit_id, updated_at FROM audit_notice_marks ORDER BY person_id LIMIT ${limit}`
        : sql`SELECT person_id, seen_audit_id, updated_at FROM audit_notice_marks WHERE person_id > ${v(after, 0)} ORDER BY person_id LIMIT ${limit}`,
  },
  {
    name: 'center_settings',
    since: '0009_center_settings.sql',
    columns: ['id', 'contact_phone', 'group_link', 'version', 'updated_at'],
    key: [0],
    insert: (r) =>
      sql`INSERT INTO center_settings (id, contact_phone, group_link, version, updated_at) SELECT ${v(r, 0)}, ${v(r, 1)}, ${v(r, 2)}, ${v(r, 3)}, ${v(r, 4)} WHERE NOT EXISTS (SELECT 1 FROM center_settings WHERE id = ${v(r, 0)})`,
    page: (after, limit) =>
      after === null
        ? sql`SELECT id, contact_phone, group_link, version, updated_at FROM center_settings ORDER BY id LIMIT ${limit}`
        : sql`SELECT id, contact_phone, group_link, version, updated_at FROM center_settings WHERE id > ${v(after, 0)} ORDER BY id LIMIT ${limit}`,
  },
];

/** The tables a database at these migrations has, in their shape there, and so a backup made from it. */
export const tablesAt = (migrations: readonly string[]): readonly TableSpec[] =>
  BACKUP_TABLES.filter(
    ({ since, before, from }) =>
      (since === undefined || migrations.includes(since)) &&
      (before === undefined || !migrations.includes(before)) &&
      (from === undefined || migrations.includes(from)),
  );

/** Version 1 only: a new format needs a new importer version (format.ts). */
const FORMAT = 1;
const MIGRATION = /^[0-9]{4}_[a-z0-9_]+\.sql$/;
const ENVIRONMENT = /^[a-z]{1,20}$/;
/** Far above the export's own cap (about 10 MB, D-108), so only a hostile file reaches it. */
export const MAX_PLAINTEXT_CHARS = 64_000_000;

export interface Backup {
  readonly environment: string;
  readonly takenAt: number;
  readonly migrations: readonly string[];
  /** Per table of `tablesAt(migrations)`, in its order, each row in the spec's column order. */
  readonly tables: readonly { readonly name: string; readonly rows: readonly Value[][] }[];
  readonly rowCount: number;
  /**
   * Tables its migrations created that the file does not hold: the backup ran after a migration and
   * before the jobs Worker that knows the table was deployed. They are empty in `tables`.
   */
  readonly absentTables: readonly string[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const hasExactly = (value: Record<string, unknown>, keys: readonly string[]): boolean =>
  Object.keys(value).length === keys.length && keys.every((key) => Object.hasOwn(value, key));

const parseLine = (line: string, what: string): unknown => {
  try {
    return JSON.parse(line);
  } catch {
    throw new BackupFileError(`The ${what} is not valid JSON.`);
  }
};

// The characters the operator commands refuse to write (renderLiteral), and the export never stores.
const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
};

const isValue = (value: unknown): value is Value =>
  value === null ||
  (typeof value === 'string' && !hasControlCharacter(value)) ||
  (typeof value === 'number' && Number.isSafeInteger(value));

const keyOf = (spec: TableSpec, row: readonly Value[]): string =>
  JSON.stringify(spec.key.map((index) => row[index] ?? null));

/**
 * Parses and checks a decrypted backup. Refuses anything the export could not have written: another
 * format, unknown or missing tables or columns, a count that differs from the rows, a value that is not
 * text, a safe integer or null, a repeated primary key, a missing end line, or anything after it.
 */
export function parseBackup(text: string): Backup {
  if (text.length > MAX_PLAINTEXT_CHARS) throw new BackupFileError('The backup is too large.');
  const lines = text.split('\n');
  if (lines.pop() !== '') throw new BackupFileError('The backup does not end with a new line.');
  const [headerLine, ...rest] = lines;
  const header = parseLine(headerLine ?? '', 'header');
  if (
    !isObject(header) ||
    !hasExactly(header, ['format', 'environment', 'takenAt', 'migrations', 'tables'])
  ) {
    throw new BackupFileError('The header is not a version 1 backup header.');
  }
  if (header['format'] !== FORMAT) throw new BackupFileError('The backup is not format version 1.');
  const { environment, takenAt, migrations, tables } = header;
  if (typeof environment !== 'string' || !ENVIRONMENT.test(environment)) {
    throw new BackupFileError('The header names no valid environment.');
  }
  if (typeof takenAt !== 'number' || !Number.isSafeInteger(takenAt) || takenAt <= 0) {
    throw new BackupFileError('The header holds no valid time.');
  }
  if (
    !Array.isArray(migrations) ||
    migrations.length === 0 ||
    !migrations.every(
      (name, index) =>
        typeof name === 'string' &&
        MIGRATION.test(name) &&
        (index === 0 || name > migrations[index - 1]),
    )
  ) {
    throw new BackupFileError('The header lists no valid migrations.');
  }
  const specs = tablesAt(migrations as string[]);
  if (!Array.isArray(tables)) throw new BackupFileError('The header lists no tables.');
  const listed = new Set(tables.map((table: unknown) => (isObject(table) ? table['name'] : null)));
  // A table added since the first export may be absent, and the operator confirms that separately.
  const absentTables = specs
    .filter(({ name, since }) => since !== undefined && !listed.has(name))
    .map(({ name }) => name);
  const held = specs.filter(({ name }) => !absentTables.includes(name));
  if (tables.length !== held.length) {
    throw new BackupFileError('The header does not list the tables of its migrations.');
  }
  // Per table: where each of the spec's columns sits in the file's lines, and how many rows follow.
  const layout = held.map((spec, index) => {
    const table: unknown = tables[index];
    if (
      !isObject(table) ||
      !hasExactly(table, ['name', 'columns', 'rows']) ||
      table['name'] !== spec.name
    ) {
      throw new BackupFileError(`The header does not list ${spec.name} in its place.`);
    }
    const columns = table['columns'];
    const rows = table['rows'];
    if (
      !Array.isArray(columns) ||
      columns.filter((column) => !spec.computed?.includes(column)).length !== spec.columns.length ||
      new Set(columns).size !== columns.length ||
      !spec.columns.every((column) => columns.includes(column))
    ) {
      throw new BackupFileError(`The columns of ${spec.name} differ from version 1's.`);
    }
    if (typeof rows !== 'number' || !Number.isSafeInteger(rows) || rows < 0) {
      throw new BackupFileError(`The row count of ${spec.name} is not valid.`);
    }
    return {
      spec,
      positions: spec.columns.map((column) => columns.indexOf(column)),
      width: columns.length,
      rows,
    };
  });
  const rowCount = layout.reduce((sum, table) => sum + table.rows, 0);
  if (rest.length !== rowCount + 1) {
    throw new BackupFileError(
      'The number of lines differs from the header: the file is cut or padded.',
    );
  }
  let cursor = 0;
  const parsed = layout.map(({ spec, positions, width, rows }) => {
    const seen = new Set<string>();
    const values: Value[][] = [];
    for (let index = 0; index < rows; index += 1) {
      const line: unknown = parseLine(rest[cursor++] ?? '', `row ${cursor}`);
      if (!Array.isArray(line) || line.length !== width || !line.every(isValue)) {
        throw new BackupFileError(`Row ${cursor} is not a valid ${spec.name} row.`);
      }
      const row = positions.map((position) => line[position] as Value);
      const key = keyOf(spec, row);
      if (seen.has(key)) throw new BackupFileError(`${spec.name} repeats a primary key.`);
      seen.add(key);
      values.push(row);
    }
    return { name: spec.name, rows: values };
  });
  const end = parseLine(rest[cursor] ?? '', 'end line');
  if (
    !isObject(end) ||
    !hasExactly(end, ['end', 'rows']) ||
    end['end'] !== true ||
    end['rows'] !== rowCount
  ) {
    throw new BackupFileError(
      'The end line is missing or differs from the header: the file is cut.',
    );
  }
  return {
    environment,
    takenAt,
    migrations: [...(migrations as string[])],
    tables: specs.map(
      ({ name }) => parsed.find((table) => table.name === name) ?? { name, rows: [] },
    ),
    rowCount,
    absentTables,
  };
}

/** Every row of a table in primary-key order, read a page at a time (a D1 response has a size limit). */
export async function readTable(
  db: MaintenanceDb,
  spec: TableSpec,
  pageSize = 500,
): Promise<Value[][]> {
  const rows: Value[][] = [];
  let after: readonly Value[] | null = null;
  for (;;) {
    const page: Row[] = await db.query(spec.page(after, pageSize));
    for (const record of page) {
      const row = spec.columns.map((column) => record[column]);
      if (!row.every(isValue)) {
        throw new RemoteError(
          `The database holds a ${spec.name} value this importer cannot compare.`,
        );
      }
      rows.push(row as Value[]);
    }
    const last = rows.at(-1);
    if (page.length < pageSize || last === undefined) return rows;
    after = spec.key.map((index) => last[index] ?? null);
  }
}

export interface TableDifference {
  readonly name: string;
  /** In the backup, not in the database. */
  readonly missing: number;
  /** Same primary key, other values. */
  readonly different: number;
  /** In the database, not in the backup. */
  readonly extra: number;
}

export function compareTable(
  spec: TableSpec,
  expected: readonly Value[][],
  actual: readonly Value[][],
): TableDifference {
  const wanted = new Map(expected.map((row) => [keyOf(spec, row), JSON.stringify(row)]));
  let different = 0;
  let extra = 0;
  let present = 0;
  for (const row of actual) {
    const stored = wanted.get(keyOf(spec, row));
    if (stored === undefined) extra += 1;
    else if (stored !== JSON.stringify(row)) different += 1;
    else present += 1;
  }
  return { name: spec.name, missing: expected.length - present - different, different, extra };
}

/** Each table of the backup against the database, in the backup's order. */
export async function compareAll(
  db: MaintenanceDb,
  backup: Backup,
): Promise<readonly TableDifference[]> {
  const differences: TableDifference[] = [];
  for (const [index, spec] of tablesAt(backup.migrations).entries()) {
    differences.push(
      compareTable(spec, backup.tables[index]?.rows ?? [], await readTable(db, spec)),
    );
  }
  return differences;
}

export const matches = (differences: readonly TableDifference[]): boolean =>
  differences.every((table) => table.missing === 0 && table.different === 0 && table.extra === 0);

const SHA256 = /^[0-9a-f]{64}$/;

/**
 * Whether this backup may go to this target (D-110): its SHA-256 is the one recorded when it was written
 * or downloaded (a backup proves nothing about who wrote it: the public key is public), its environment
 * is the target's, a production backup never goes to the local database, and this checkout knows its
 * migrations. Throws the reason.
 */
export function checkBackupFor(input: {
  readonly backup: Backup;
  readonly sha256: string;
  readonly recordedSha256: string;
  readonly remote: string | undefined;
  readonly checkout: readonly string[];
}): void {
  const { backup, remote } = input;
  if (!SHA256.test(input.recordedSha256)) {
    throw new RemoteError('--sha256 must be the recorded SHA-256, 64 lowercase hex characters.');
  }
  if (input.sha256 !== input.recordedSha256) {
    throw new RemoteError(
      "This file's SHA-256 is not the recorded one: it is another backup, or it was changed.",
    );
  }
  if (remote === undefined && backup.environment === 'production') {
    throw new RemoteError('A production backup is imported only with --remote production.');
  }
  if (remote !== undefined && backup.environment !== remote) {
    throw new RemoteError(`This is a ${backup.environment} backup; it cannot go to ${remote}.`);
  }
  if (!knownMigrations(backup.migrations, input.checkout)) {
    throw new RemoteError(
      'The backup was made by code with migrations this checkout does not have; use a newer checkout.',
    );
  }
}

/** Whether `exported` is the first part of `checkout`: the export was made by code this checkout knows. */
export const knownMigrations = (
  exported: readonly string[],
  checkout: readonly string[],
): boolean =>
  exported.length <= checkout.length && exported.every((name, index) => name === checkout[index]);

export interface TargetCheck {
  /** Rows of the backup the database already holds identically. */
  readonly present: number;
}

/**
 * Refuses a database that is not at exactly the backup's migrations, or that holds a row the backup
 * does not hold identically: an import must never mix two datasets.
 */
export async function checkTarget(db: MaintenanceDb, backup: Backup): Promise<TargetCheck> {
  const applied = (await db.query(sql`SELECT name FROM d1_migrations ORDER BY id`)).map(
    (row) => row['name'],
  );
  if (
    applied.length !== backup.migrations.length ||
    applied.some((name, index) => name !== backup.migrations[index])
  ) {
    throw new RemoteError(
      "The database's migrations differ from the backup's: migrate it up to the backup's last migration first (data.yml).",
    );
  }
  const differences = await compareAll(db, backup);
  const foreign = differences.filter((table) => table.different > 0 || table.extra > 0);
  if (foreign.length > 0) {
    throw new RemoteError(
      `The database holds rows this backup does not (${foreign.map((table) => table.name).join(', ')}); nothing was imported.`,
    );
  }
  return {
    present: differences.reduce(
      (sum, table) =>
        sum + (backup.tables.find((t) => t.name === table.name)?.rows.length ?? 0) - table.missing,
      0,
    ),
  };
}

export interface ImportResult {
  readonly confirmed: boolean;
  readonly differences: readonly TableDifference[];
  /** Why a request failed, in words that are safe to show; the comparison decides the outcome. */
  readonly problem?: string;
}

/**
 * Inserts every row in parent-first order, `batchSize` guarded statements per request, then compares
 * every table. A failed request stops the inserts but not the comparison: it is not proof that nothing
 * was stored, and running the import again completes it.
 */
export async function importBackup(
  db: MaintenanceDb,
  backup: Backup,
  batchSize = 50,
): Promise<ImportResult> {
  let problem: string | undefined;
  insert: for (const [index, spec] of tablesAt(backup.migrations).entries()) {
    const rows = backup.tables[index]?.rows ?? [];
    for (let start = 0; start < rows.length; start += batchSize) {
      try {
        await db.apply(rows.slice(start, start + batchSize).map((row) => spec.insert(row)));
      } catch (error) {
        problem =
          error instanceof RemoteError
            ? error.message
            : 'The local database command reported a failure.';
        break insert;
      }
    }
  }
  const differences = await compareAll(db, backup);
  return {
    confirmed: matches(differences),
    differences,
    ...(problem === undefined ? {} : { problem }),
  };
}
