// What the export reads (T0.8c, D-108; T2.0, D-130): whole tables, a page at a time, and a fingerprint of
// the database before and after. Reads only. This is the one file outside its owner that may read
// `audit_log`, because a backup covers every module's tables.
import type { Database } from '../../platform/db/database.ts';
import { type SqlStatement, sql } from '../../platform/db/sql.ts';
import { INCLUDED_TABLES, type IncludedTable, type Row } from './model/format.ts';

type Key = readonly (string | number)[];

interface TableRead {
  /** The primary key, in the order of the pages. */
  readonly key: readonly string[];
  /** A key before every row's: IDs are text of at least one character, or integers from 1. */
  readonly start: Key;
  /**
   * Every column, so one added later is never left out. People are named column by column, without the
   * computed one (export.test.ts compares with the schema).
   */
  readonly page: (after: Key, limit: number) => SqlStatement;
  /**
   * The row count, the sum of the versions and the newest times: they show a write between two pages.
   * A table without a version or a time is only ever changed together with an audit entry.
   */
  readonly state: SqlStatement;
}

const READS: Readonly<Record<IncludedTable, TableRead>> = {
  people: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT id, full_name, gender, status, created_at, updated_at, erased_at, version FROM people WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t, max(erased_at) AS e FROM people`,
  },
  accounts: {
    key: ['person_id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM accounts WHERE person_id > ${id} ORDER BY person_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t FROM accounts`,
  },
  students: {
    key: ['person_id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM students WHERE person_id > ${id} ORDER BY person_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, max(created_at) AS t FROM students`,
  },
  guardianships: {
    key: ['student_id', 'guardian_id'],
    start: ['', ''],
    page: ([student = '', guardian = ''], limit) =>
      sql`SELECT * FROM guardianships WHERE (student_id, guardian_id) > (${student}, ${guardian}) ORDER BY student_id, guardian_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, max(created_at) AS t FROM guardianships`,
  },
  sections: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM sections WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t FROM sections`,
  },
  section_schedule: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM section_schedule WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, count(valid_to) AS e, max(valid_from) AS f, max(valid_to) AS t FROM section_schedule`,
  },
  section_teachers: {
    key: ['section_id', 'teacher_id'],
    start: ['', ''],
    page: ([section = '', teacher = ''], limit) =>
      sql`SELECT * FROM section_teachers WHERE (section_id, teacher_id) > (${section}, ${teacher}) ORDER BY section_id, teacher_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, max(created_at) AS t FROM section_teachers`,
  },
  enrollments: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM enrollments WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, count(ended_at) AS e, max(created_at) AS t, max(ended_at) AS u FROM enrollments`,
  },
  center_closures: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM center_closures WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    // Never changed, only added and removed: both leave an audit entry too.
    state: sql`SELECT count(*) AS n, max(created_at) AS t FROM center_closures`,
  },
  class_sessions: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM class_sessions WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(created_at) AS t, max(submitted_at) AS u FROM class_sessions`,
  },
  attendance: {
    key: ['session_id', 'student_id'],
    start: ['', ''],
    page: ([session = '', student = ''], limit) =>
      sql`SELECT * FROM attendance WHERE (session_id, student_id) > (${session}, ${student}) ORDER BY session_id, student_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t FROM attendance`,
  },
  evaluations: {
    key: ['session_id', 'student_id'],
    start: ['', ''],
    page: ([session = '', student = ''], limit) =>
      sql`SELECT * FROM evaluations WHERE (session_id, student_id) > (${session}, ${student}) ORDER BY session_id, student_id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t FROM evaluations`,
  },
  assignments: {
    key: ['id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM assignments WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, count(replaced_at) AS r, max(created_at) AS t, max(replaced_at) AS u FROM assignments`,
  },
  account_roles: {
    key: ['person_id', 'role'],
    start: ['', ''],
    page: ([person = '', role = ''], limit) =>
      sql`SELECT * FROM account_roles WHERE (person_id, role) > (${person}, ${role}) ORDER BY person_id, role LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n FROM account_roles`,
  },
  retired_login_codes: {
    key: ['code'],
    start: [''],
    page: ([code = ''], limit) =>
      sql`SELECT * FROM retired_login_codes WHERE code > ${code} ORDER BY code LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n FROM retired_login_codes`,
  },
  audit_log: {
    key: ['id'],
    start: [0],
    page: ([id = 0], limit) =>
      sql`SELECT * FROM audit_log WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, max(id) AS i FROM audit_log`,
  },
  audit_notice_marks: {
    key: ['person_id'],
    start: [''],
    page: ([id = ''], limit) =>
      sql`SELECT * FROM audit_notice_marks WHERE person_id > ${id} ORDER BY person_id LIMIT ${limit}`,
    // Reading the notices moves a mark and leaves no audit entry.
    state: sql`SELECT count(*) AS n, sum(seen_audit_id) AS s, max(updated_at) AS t FROM audit_notice_marks`,
  },
  center_settings: {
    key: ['id'],
    start: [0],
    page: ([id = 0], limit) =>
      sql`SELECT * FROM center_settings WHERE id > ${id} ORDER BY id LIMIT ${limit}`,
    state: sql`SELECT count(*) AS n, sum(version) AS v, max(updated_at) AS t FROM center_settings`,
  },
};

export interface DatabaseState {
  readonly migrations: readonly string[];
  /** Every table of the database, included or not. */
  readonly liveTables: readonly string[];
  /** Equal for two readings with no write between them. */
  readonly fingerprint: string;
}

const names = (rows: readonly Row[] | undefined): string[] =>
  (rows ?? []).map(({ name }) => String(name));

/** In one transaction, so the fingerprint is of one moment. */
export async function readState(db: Pick<Database, 'snapshot'>): Promise<DatabaseState> {
  const results = await db.snapshot([
    sql`SELECT name FROM d1_migrations ORDER BY id`,
    sql`SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name`,
    ...INCLUDED_TABLES.map(({ name }) => READS[name].state),
  ]);
  return {
    migrations: names(results[0]),
    liveTables: names(results[1]),
    fingerprint: JSON.stringify(results),
  };
}

/** A table's rows in primary-key order, a page at a time. */
export async function* readPages(
  db: Pick<Database, 'snapshot'>,
  table: IncludedTable,
  limit: number,
): AsyncGenerator<readonly Row[]> {
  const { key, start, page } = READS[table];
  let after = start;
  for (;;) {
    const [rows = []] = await db.snapshot([page(after, limit)]);
    if (rows.length > 0) yield rows;
    const last = rows.at(-1);
    if (last === undefined || rows.length < limit) return;
    after = key.map((column) => {
      const value = last[column];
      if (typeof value !== 'string' && typeof value !== 'number') {
        throw new TypeError('A primary key is neither text nor a number.');
      }
      return value;
    });
  }
}
