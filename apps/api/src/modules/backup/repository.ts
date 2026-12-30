// What the export reads (T0.8c, D-108): whole tables, in one transaction. Reads only. This is the one
// file outside its owner that may read `audit_log`, because a backup covers every module's tables.
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { INCLUDED_TABLES, type IncludedTable, type Row } from './model/format.ts';

/**
 * Every column, so one added later is never left out; ordered by key, so two backups compare. People
 * are named column by column, without the computed one (export.test.ts compares with the schema).
 */
const READS: Readonly<Record<IncludedTable, SqlStatement>> = {
  people: sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at, version FROM people ORDER BY id`,
  accounts: sql`SELECT * FROM accounts ORDER BY person_id`,
  students: sql`SELECT * FROM students ORDER BY person_id`,
  guardianships: sql`SELECT * FROM guardianships ORDER BY student_id, guardian_id`,
  sections: sql`SELECT * FROM sections ORDER BY id`,
  section_schedule: sql`SELECT * FROM section_schedule ORDER BY id`,
  section_teachers: sql`SELECT * FROM section_teachers ORDER BY section_id, teacher_id`,
  enrollments: sql`SELECT * FROM enrollments ORDER BY id`,
  account_roles: sql`SELECT * FROM account_roles ORDER BY person_id, role`,
  retired_login_codes: sql`SELECT * FROM retired_login_codes ORDER BY code`,
  audit_log: sql`SELECT * FROM audit_log ORDER BY id`,
  audit_notice_marks: sql`SELECT * FROM audit_notice_marks ORDER BY person_id`,
  center_settings: sql`SELECT * FROM center_settings ORDER BY id`,
};

export interface Snapshot {
  readonly migrations: readonly string[];
  /** Every table of the database, included or not. */
  readonly liveTables: readonly string[];
  readonly rows: Readonly<Record<IncludedTable, readonly Row[]>>;
}

const names = (rows: readonly Row[] | undefined): string[] =>
  (rows ?? []).map(({ name }) => String(name));

export async function readSnapshot(db: Pick<Database, 'snapshot'>): Promise<Snapshot> {
  const results = await db.snapshot([
    sql`SELECT name FROM d1_migrations ORDER BY id`,
    sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    ...INCLUDED_TABLES.map(({ name }) => READS[name]),
  ]);
  const [migrations, liveTables, ...tables] = results;
  const rows = Object.fromEntries(
    INCLUDED_TABLES.map(({ name }, index) => [name, tables[index] ?? []]),
  ) as Record<IncludedTable, readonly Row[]>;
  return { migrations: names(migrations), liveTables: names(liveTables), rows };
}
