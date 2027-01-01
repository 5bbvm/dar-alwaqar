// Helpers for the erasure tests (D-089): test-only tables that stand in for the subject history later
// modules will add, a participant that erases them, and the run-time scans over every table.
//
// The test tables carry the prefix `zz_test_` and are created through the Workers binding, because
// the `sql` tag has no raw schema API and production code has none either. The scans also read with
// the binding: they need table and column names from `sqlite_master`, which the tag cannot bind.
// Nothing here is reachable from production code.
import { env } from 'cloudflare:workers';
import type { Database } from '../platform/db/database.ts';
import { sql } from '../platform/db/sql.ts';
import type { ErasureParticipant } from '../platform/erasure/participant.ts';

export const TEST_TABLE_PREFIX = 'zz_test_';

function binding() {
  const d1 = env.DB;
  if (d1 === undefined) throw new Error('The test D1 binding is missing.');
  return d1;
}

/**
 * Creates the history stand-ins: attendance with a data subject (`student_id`), an actor
 * (`marked_by`) and a free-text column (`comment`), plus an orphan table that no participant covers,
 * for the scan canaries.
 */
export async function createTestTables(): Promise<void> {
  const d1 = binding();
  await d1.batch([
    d1.prepare(
      `CREATE TABLE IF NOT EXISTS zz_test_attendance (
         id INTEGER PRIMARY KEY AUTOINCREMENT,
         student_id TEXT NOT NULL REFERENCES people (id) ON DELETE RESTRICT,
         marked_by TEXT REFERENCES people (id) ON DELETE RESTRICT,
         comment TEXT
       ) STRICT`,
    ),
    d1.prepare('CREATE TABLE IF NOT EXISTS zz_test_orphan (note TEXT, ref TEXT) STRICT'),
  ]);
}

/**
 * The accounts participant extended with the test tables: it keeps the real participant's behaviour
 * and name (the audit entry accepts only registered names), and adds the stand-in history. Anonymising
 * clears the free text and keeps the rows; a hard delete removes the subject's rows. Rows where the
 * person is only the actor are never touched.
 */
export function withTestHistory(real: ErasureParticipant): ErasureParticipant {
  return {
    name: real.name,
    columns: [
      ...real.columns,
      {
        table: 'zz_test_attendance',
        column: 'student_id',
        kind: 'subject',
        freeText: ['comment'],
      },
      { table: 'zz_test_attendance', column: 'marked_by', kind: 'actor' },
    ],
    async anonymise(personId) {
      return [
        ...(await real.anonymise(personId)),
        sql`UPDATE zz_test_attendance SET comment = NULL WHERE student_id = ${personId}`,
      ];
    },
    async hardDelete(personId) {
      return [
        ...(await real.hardDelete(personId)),
        sql`DELETE FROM zz_test_attendance WHERE student_id = ${personId}`,
      ];
    },
  };
}

/** Plants an attendance row: `studentId` is the data subject, `markedBy` the actor. */
export function plantAttendance(
  db: Database,
  studentId: string,
  markedBy: string | null,
  comment: string,
): Promise<number> {
  return db.run(
    sql`INSERT INTO zz_test_attendance (student_id, marked_by, comment) VALUES (${studentId}, ${markedBy}, ${comment})`,
  );
}

/** Every table in the database that holds data (SQLite's and the platform's own are excluded). */
export async function userTables(
  options: { readonly skip?: readonly string[] } = {},
): Promise<string[]> {
  const result = await binding()
    .prepare(
      `SELECT name FROM sqlite_master WHERE type = 'table'
         AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'
         AND name <> 'd1_migrations' ORDER BY name`,
    )
    .all<{ name: string }>();
  return result.results
    .map((row) => row.name)
    .filter((name) => !(options.skip ?? []).includes(name));
}

/** The text of every cell of a table, one string per row (BLOBs as hex, NULL as empty). */
async function rowsAsText(
  table: string,
): Promise<{ readonly columns: string[]; readonly rows: string[][] }> {
  const d1 = binding();
  const info = await d1
    .prepare(`SELECT name FROM pragma_table_info('${table}')`)
    .all<{ name: string }>();
  const columns = info.results.map((row) => row.name);
  const cast = columns.map((column) => `CAST("${column}" AS TEXT) AS "${column}"`).join(', ');
  const data = await d1
    .prepare(`SELECT ${cast} FROM "${table}"`)
    .all<Record<string, string | null>>();
  return { columns, rows: data.results.map((row) => columns.map((column) => row[column] ?? '')) };
}

export interface Hit {
  readonly table: string;
  readonly column: string;
}

/** Where any of these values appears, as a substring, in any cell of the given tables. Each table is read once. */
export async function findValues(
  values: readonly string[],
  tables: readonly string[],
): Promise<Hit[]> {
  const hits: Hit[] = [];
  for (const table of tables) {
    const { columns, rows } = await rowsAsText(table);
    columns.forEach((column, index) => {
      if (rows.some((row) => values.some((value) => (row[index] ?? '').includes(value)))) {
        hits.push({ table, column });
      }
    });
  }
  return hits;
}

export const findValue = (value: string, tables: readonly string[]): Promise<Hit[]> =>
  findValues([value], tables);
