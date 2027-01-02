// The backup format, version 2 (T2.0, D-130). A backup is a folder of the bucket: encrypted parts, and a
// manifest written last, in clear. A part is JSON lines, one array of column values per row, in the
// manifest's order of tables and columns. Objects are locked for 35 days and outlive the code, so any
// change to the lines or the manifest needs a new version. Version 1 (D-108) was one file per backup: it
// is no longer written, but still listed and downloaded until the last one expires.
//
// Plain data and functions only: the jobs Worker imports this file, so it must not reach the routes' libraries.

export const BACKUP_FORMAT = 2;
export const BACKUP_PREFIX = 'exports/v2/';
export const BACKUP_PREFIX_V1 = 'exports/v1/';
export const MANIFEST = 'manifest.json';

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
  { name: 'center_closures', columns: ['id', 'starts_on', 'ends_on', 'label', 'created_at'] },
  {
    name: 'class_sessions',
    columns: [
      'id',
      'section_id',
      'held_on',
      'starts_minute',
      'ends_minute',
      'kind',
      'status',
      'submitted_at',
      'version',
      'created_at',
    ],
  },
  {
    name: 'attendance',
    columns: ['session_id', 'student_id', 'status', 'version', 'updated_at'],
  },
  {
    name: 'evaluations',
    columns: [
      'session_id',
      'student_id',
      'memorization',
      'tajweed',
      'behavior',
      'note_key_id',
      'note_iv',
      'note_ciphertext',
      'version',
      'updated_at',
    ],
  },
  {
    name: 'assignments',
    columns: ['id', 'student_id', 'key_id', 'iv', 'ciphertext', 'created_at', 'replaced_at'],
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
  access_requests: 'they live for a day, and are written again after a restore',
  notifications: 'the inbox is empty after an import (D-119)',
  push_subscriptions: 'every phone registers again when the app opens (D-119)',
  push_outbox: 'a push is worth nothing hours later (D-119)',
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

/** What the importer's bulk insert can carry (scripts/lib/backup-import.ts): any text but a NUL. */
const isRestorable = (value: unknown): boolean =>
  value === null ||
  (typeof value === 'string' && !value.includes('\0') && value.isWellFormed()) ||
  (typeof value === 'number' && Number.isSafeInteger(value));

const same = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((value) => b.includes(value));

/** Whether the columns read are the reviewed ones, in any order. */
export const knownColumns = (table: BackupTable, columns: readonly string[]): boolean =>
  same(columns, table.columns);

/** One row's line, and how many of its values a restore would refuse. */
export function encodeRow(
  columns: readonly string[],
  row: Row,
): { readonly line: string; readonly unrestorable: number } {
  const values = columns.map((column) => row[column]);
  return {
    line: `${JSON.stringify(values)}\n`,
    unrestorable: values.filter((value) => !isRestorable(value)).length,
  };
}

export interface BackupPart {
  readonly name: string;
  /** Of the encrypted part. */
  readonly sha256: string;
  readonly bytes: number;
  readonly rows: number;
}

/** What makes the parts a backup. Its own SHA-256 is the one the operator records. */
export interface BackupManifest {
  readonly format: typeof BACKUP_FORMAT;
  readonly environment: string;
  /** The fingerprint of the public key the parts are encrypted to. */
  readonly recipient: string;
  readonly takenAt: number;
  readonly migrations: readonly string[];
  readonly tables: readonly (BackupTable & { readonly rows: number })[];
  readonly parts: readonly BackupPart[];
}

/** Parts count from 1. Four digits: more parts than one run could ever write. */
export const partName = (number: number): string => `part-${String(number).padStart(4, '0')}.age`;

/** A backup's folder. Fixed-width UTC; `random` keeps two runs of one second apart. */
export function backupFolder(takenAt: number, random: string): string {
  const time = new Date(takenAt).toISOString().slice(0, 19).replaceAll(':', '-');
  return `${BACKUP_PREFIX}${time}Z-${random.slice(0, 8)}/`;
}

const TIME = String.raw`(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z-[0-9a-f]{8}`;
/** The key that stands for a whole backup: a manifest, or a version 1 file. */
export const BACKUP_KEY = new RegExp(
  String.raw`^exports/(?:v2/${TIME}/manifest\.json|v1/${TIME}\.age)$`,
);

export interface BackupKey {
  /** To the second. */
  readonly takenAt: number;
  /** The folder of a version 2 backup, or null for a version 1 file. */
  readonly folder: string | null;
  /** What a download is saved as. */
  readonly fileName: string;
}

/** What a key says about its backup, or null when it is not a backup's: a part alone is none. */
export function parseBackupKey(key: string): BackupKey | null {
  const match = BACKUP_KEY.exec(key);
  if (match === null) return null;
  const [day, hours, minutes, seconds] = match.slice(1).filter((group) => group !== undefined);
  const takenAt = Date.parse(`${day}T${hours}:${minutes}:${seconds}Z`);
  if (Number.isNaN(takenAt)) return null;
  if (key.startsWith(BACKUP_PREFIX_V1)) {
    return { takenAt, folder: null, fileName: key.slice(BACKUP_PREFIX_V1.length) };
  }
  const folder = key.slice(0, -MANIFEST.length);
  return { takenAt, folder, fileName: `${folder.slice(BACKUP_PREFIX.length, -1)}.tar` };
}
