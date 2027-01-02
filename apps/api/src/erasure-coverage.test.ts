// The mechanical erasure checks on the MIGRATED schema (D-089): every column that refers to a person is
// declared by a registered participant, every participant has a fixture, and no column that looks
// like a person reference is left unexplained. It reads `pragma_foreign_key_list` and
// `pragma_table_info` for every table, so a table added by any later migration is covered at once.
// The scan tests with planted values live in erasure-scan.test.ts, which has its own database.
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { erasureParticipants } from './app.ts';
import { erasureParticipantNames } from './modules/audit/index.ts';
import { sql } from './platform/db/sql.ts';
import { checkCoverage, type ForeignKey } from './platform/erasure/coverage.ts';
import { sharedDb } from './testing/accounts-fixture.workerd.ts';
import { NO_DB_DEPS, testConfig } from './testing/deps.ts';
import { ERASURE_FIXTURES } from './testing/erasure-fixtures.workerd.ts';
import { TEST_TABLE_PREFIX } from './testing/erasure-scan.workerd.ts';

const participants = erasureParticipants({ ...NO_DB_DEPS, db: sharedDb, config: testConfig() });

const isUserTable = (name: string): boolean =>
  !name.startsWith('sqlite_') &&
  !name.startsWith('_cf_') &&
  name !== 'd1_migrations' &&
  !name.startsWith(TEST_TABLE_PREFIX);

const FkRow = z.object({
  tbl: z.string(),
  col: z.string(),
  refTable: z.string(),
  refCol: z.string().nullable(),
  seq: z.number(),
});
const ColumnRow = z.object({ tbl: z.string(), col: z.string(), pk: z.number() });

/**
 * A foreign key that names no column (`REFERENCES accounts`) points at the referenced table's primary
 * key: its seq-th key column, in primary-key order. Guessing `id` would miss a table keyed otherwise.
 */
function resolveReference(
  refCol: string | null,
  seq: number,
  refTable: string,
  tableColumns: readonly { tbl: string; col: string; pk: number }[],
): string {
  if (refCol !== null) return refCol;
  const keyColumns = tableColumns
    .filter((column) => column.tbl === refTable && column.pk > 0)
    .sort((a, b) => a.pk - b.pk);
  const column = keyColumns[seq];
  if (column === undefined) throw new Error(`Cannot resolve the key of ${refTable} (seq ${seq}).`);
  return column.col;
}

async function foreignKeys(): Promise<ForeignKey[]> {
  const rows = await sharedDb.all(
    sql`SELECT m.name AS tbl, f."from" AS col, f."table" AS refTable, f."to" AS refCol, f.seq AS seq
        FROM sqlite_master m, pragma_foreign_key_list(m.name) f
        WHERE m.type = 'table'`,
    FkRow,
  );
  const tableColumns = await columns();
  return rows
    .filter((row) => isUserTable(row.tbl))
    .map((row) => ({
      table: row.tbl,
      column: row.col,
      refTable: row.refTable,
      refColumn: resolveReference(row.refCol, row.seq, row.refTable, tableColumns),
    }));
}

async function columns() {
  const rows = await sharedDb.all(
    sql`SELECT m.name AS tbl, p.name AS col, p.pk AS pk
        FROM sqlite_master m, pragma_table_info(m.name) p
        WHERE m.type = 'table'`,
    ColumnRow,
  );
  return rows.filter((row) => isUserTable(row.tbl));
}

describe('foreign-key coverage on the migrated schema', () => {
  it('has no migrated table with the test-table prefix, so the prefix exclusion hides nothing', async () => {
    // This file's database holds the migrations only (no test tables are created here), so any
    // table carrying the prefix came from a migration and would otherwise escape every check.
    const tables = await sharedDb.all(
      sql`SELECT name FROM sqlite_master WHERE type = 'table'`,
      z.object({ name: z.string() }),
    );
    expect(tables.filter((table) => table.name.startsWith(TEST_TABLE_PREFIX))).toEqual([]);
  });

  it('reads real foreign keys, so the check below is not vacuous', async () => {
    const keys = await foreignKeys();
    expect(keys).toContainEqual({
      table: 'accounts',
      column: 'person_id',
      refTable: 'people',
      refColumn: 'id',
    });
    expect(keys).toContainEqual({
      table: 'account_roles',
      column: 'person_id',
      refTable: 'accounts',
      refColumn: 'person_id',
    });
  });

  it('has every person-linked column declared by a registered participant', async () => {
    expect(checkCoverage(await foreignKeys(), participants)).toEqual([]);
  });

  it('would fail if a participant were not registered', async () => {
    const withoutAccounts = participants.filter((participant) => participant.name !== 'accounts');
    expect(checkCoverage(await foreignKeys(), withoutAccounts)).toEqual([
      'account_roles.person_id refers to a person and no erasure participant declares it',
      'accounts.person_id refers to a person and no erasure participant declares it',
      'sessions.person_id refers to a person and no erasure participant declares it',
    ]);
  });

  it('declares only columns that exist', async () => {
    const existing = new Set((await columns()).map((row) => `${row.tbl}.${row.col}`));
    for (const participant of participants) {
      for (const { table, column, freeText } of participant.columns) {
        expect(existing.has(`${table}.${column}`), `${table}.${column}`).toBe(true);
        for (const text of freeText ?? []) {
          expect(existing.has(`${table}.${text}`), `${table}.${text}`).toBe(true);
        }
      }
    }
  });
});

describe('the registry and the fixtures', () => {
  it('has unique participant names, each a machine name the audit log accepts', () => {
    const names = participants.map((participant) => participant.name);
    expect(new Set(names).size).toBe(names.length);
    expect(erasureParticipantNames(names)).toEqual(names);
  });

  it('has exactly one fixture for every registered participant, and none for an unknown one', () => {
    const names = participants.map((participant) => participant.name).sort();
    const fixtureNames = ERASURE_FIXTURES.map((fixture) => fixture.participant).sort();
    expect(fixtureNames).toEqual(names);
  });
});

describe('person-looking columns (R7)', () => {
  /** Columns that look like a person reference but are not one, each with its reason. */
  const NOT_A_PERSON_REFERENCE: Readonly<Record<string, string>> = {
    'audit_log.request_id': 'a trace ID, not a person',
    'audit_notice_marks.seen_audit_id': 'an audit log ID, not a person',
    'mfa_totp.key_id': 'a keyring entry ID, not a person',
    'mfa_codes.key_id': 'a keyring entry ID, not a person',
    'evaluations.note_key_id': 'a keyring entry ID, not a person',
    'assignments.key_id': 'a keyring entry ID, not a person',
    'push_subscriptions.vapid_key_id': 'which push key the phone registered with, not a person',
    'mfa_passkeys.credential_id': "a WebAuthn credential ID: the passkey's, not a person's",
  };
  const LOOKS_LIKE_PERSON = /(?:^|_)person_id$|_by$|^actor_id$|^subject_id$|_id$/;

  it('explains every column that looks like a person reference', async () => {
    const keys = await foreignKeys();
    const covered = new Set(keys.map((key) => `${key.table}.${key.column}`));
    for (const participant of participants) {
      for (const { table, column } of participant.columns) covered.add(`${table}.${column}`);
    }
    const unexplained = (await columns())
      .filter((row) => row.pk === 0 && LOOKS_LIKE_PERSON.test(row.col))
      .map((row) => `${row.tbl}.${row.col}`)
      .filter((key) => !covered.has(key) && !(key in NOT_A_PERSON_REFERENCE));
    expect(unexplained).toEqual([]);
  });

  it('would flag an unexplained column: the pattern matches the shapes it should', () => {
    for (const name of [
      'student_person_id',
      'person_id',
      'marked_by',
      'actor_id',
      'subject_id',
      'owner_id',
    ]) {
      expect(LOOKS_LIKE_PERSON.test(name), name).toBe(true);
    }
    for (const name of ['id_hash', 'login_code', 'role', 'status', 'details']) {
      expect(LOOKS_LIKE_PERSON.test(name), name).toBe(false);
    }
  });
});

describe('resolving a foreign key that names no column', () => {
  const tableColumns = [
    { tbl: 'accounts', col: 'person_id', pk: 1 },
    { tbl: 'accounts', col: 'login_code', pk: 0 },
    { tbl: 'pair', col: 'b', pk: 2 },
    { tbl: 'pair', col: 'a', pk: 1 },
  ];
  it('uses the named column when there is one', () => {
    expect(resolveReference('login_code', 0, 'accounts', tableColumns)).toBe('login_code');
  });
  it('falls back to the referenced primary key, not to a guessed id', () => {
    expect(resolveReference(null, 0, 'accounts', tableColumns)).toBe('person_id');
  });
  it('follows primary-key order for a composite key', () => {
    expect(resolveReference(null, 1, 'pair', tableColumns)).toBe('b');
  });
  it('refuses a key it cannot resolve rather than guessing', () => {
    expect(() => resolveReference(null, 0, 'nowhere', tableColumns)).toThrow();
  });
});
