// The backup format, version 1 (T0.8c, D-108). JSON lines: a header, one array of column values per row
// in the header's order, and a last line with the total. The file is then encrypted with age. Objects are
// locked for 35 days and outlive the code, so any change to the lines needs a new version.
//
// Plain data and functions only: the jobs Worker imports this file, so it must not reach the routes' libraries.

export const BACKUP_FORMAT = 1;
export const BACKUP_PREFIX = 'exports/v1/';

export interface BackupTable {
  readonly name: string;
  /** The columns at the last review. The file records the database's own. */
  readonly columns: readonly string[];
}

/**
 * The tables a backup holds, parents before children, so a restore can insert in this order. A new table
 * goes at its place and keeps the format's version: the header names the file's own tables, and the
 * importer knows from its migrations which ones to expect.
 */
export const INCLUDED_TABLES = [
  {
    name: 'people',
    // Without `search_key`, which the database computes from the name.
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
  },
  {
    name: 'accounts',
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
  },
  { name: 'students', columns: ['person_id', 'created_at'] },
  { name: 'guardianships', columns: ['student_id', 'guardian_id', 'created_at'] },
  {
    name: 'sections',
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
  },
  {
    name: 'section_schedule',
    columns: [
      'id',
      'section_id',
      'weekday',
      'starts_minute',
      'ends_minute',
      'valid_from',
      'valid_to',
    ],
  },
  { name: 'section_teachers', columns: ['section_id', 'teacher_id', 'created_at'] },
  {
    name: 'enrollments',
    columns: ['id', 'student_id', 'section_id', 'starts_on', 'ends_on', 'created_at', 'ended_at'],
  },
  { name: 'account_roles', columns: ['person_id', 'role'] },
  { name: 'retired_login_codes', columns: ['code'] },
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
  },
  { name: 'audit_notice_marks', columns: ['person_id', 'seen_audit_id', 'updated_at'] },
  {
    name: 'center_settings',
    columns: ['id', 'contact_phone', 'group_link', 'version', 'updated_at'],
  },
] as const satisfies readonly BackupTable[];

export type IncludedTable = (typeof INCLUDED_TABLES)[number]['name'];

/** The tables a backup leaves out, each with its reason. A new table must join one of the two lists. */
export const EXCLUDED_TABLES: Readonly<Record<string, string>> = {
  sessions: 'everyone signs in again after a restore',
  mfa_pending: 'sign-in steps live for minutes',
  login_throttle: 'failed sign-in counters start again',
  password_blocklist: 'the migrations bring it',
  erasure_requests: 'they live for a day, and the erasure ledger decides after a restore',
  mfa_state: 'a restore clears every second factor (D-106 answer 4)',
  mfa_totp: 'a restore clears every second factor (D-106 answer 4)',
  mfa_passkeys: 'a restore clears every second factor (D-106 answer 4)',
  mfa_codes: 'a restore clears every second factor (D-106 answer 4)',
  d1_migrations: 'the header lists the applied migrations',
};

/** Tables SQLite and D1 keep for themselves. */
const isInternal = (name: string): boolean => name.startsWith('sqlite_') || name.startsWith('_cf_');

/** The tables of the database that neither list knows. */
export function unclassifiedTables(live: readonly string[]): string[] {
  const included = new Set<string>(INCLUDED_TABLES.map(({ name }) => name));
  return live.filter(
    (name) => !isInternal(name) && !included.has(name) && !Object.hasOwn(EXCLUDED_TABLES, name),
  );
}

export type Row = Readonly<Record<string, unknown>>;

export interface BackupContent {
  readonly environment: string;
  readonly takenAt: number;
  readonly migrations: readonly string[];
  readonly tables: readonly (BackupTable & { readonly rows: readonly Row[] })[];
}

export interface EncodedBackup {
  readonly text: string;
  readonly rows: number;
  /** Tables whose columns differ from the reviewed list. */
  readonly changedTables: readonly string[];
  /** Values a restore would refuse: control characters, fractions, unsafe integers, binary. */
  readonly unrestorableValues: number;
}

// The same characters `renderLiteral` refuses, which the operator commands write with (D-097).
const hasControlCharacter = (value: string): boolean => {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
};

const isRestorable = (value: unknown): boolean =>
  value === null ||
  (typeof value === 'string' && !hasControlCharacter(value)) ||
  (typeof value === 'number' && Number.isSafeInteger(value));

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

export function encodeBackup(content: BackupContent): EncodedBackup {
  const changedTables: string[] = [];
  let unrestorableValues = 0;
  let rows = 0;
  const lines: string[] = [];
  const tables = content.tables.map((table) => {
    const [first] = table.rows;
    const columns = first === undefined ? [...table.columns] : Object.keys(first);
    if (!same(columns, table.columns)) changedTables.push(table.name);
    for (const row of table.rows) {
      const values = columns.map((column) => row[column]);
      for (const value of values) if (!isRestorable(value)) unrestorableValues += 1;
      lines.push(JSON.stringify(values));
    }
    rows += table.rows.length;
    return { name: table.name, columns, rows: table.rows.length };
  });
  const header = {
    format: BACKUP_FORMAT,
    environment: content.environment,
    takenAt: content.takenAt,
    migrations: content.migrations,
    tables,
  };
  return {
    text: `${[JSON.stringify(header), ...lines, JSON.stringify({ end: true, rows })].join('\n')}\n`,
    rows,
    changedTables,
    unrestorableValues,
  };
}

const KEY = /^exports\/v1\/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z-[0-9a-f]{8}\.age$/;

/** Fixed-width UTC, so the keys sort by time. `random` keeps two runs of one second apart. */
export function backupKey(takenAt: number, random: string): string {
  const time = new Date(takenAt).toISOString().slice(0, 19).replaceAll(':', '-');
  return `${BACKUP_PREFIX}${time}Z-${random.slice(0, 8)}.age`;
}

/** When the backup under this key was taken, to the second, or null when it is not a backup's key. */
export function backupTime(key: string): number | null {
  const match = KEY.exec(key);
  if (match === null) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
  return Number.isNaN(time) ? null : time;
}
