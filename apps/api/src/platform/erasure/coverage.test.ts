import { describe, expect, it } from 'vitest';
import { checkCoverage, type ForeignKey, personLinkedColumns } from './coverage.ts';
import type { ErasureColumn, ErasureParticipant } from './participant.ts';

const fk = (table: string, column: string, refTable: string, refColumn: string): ForeignKey => ({
  table,
  column,
  refTable,
  refColumn,
});

const participant = (name: string, columns: readonly ErasureColumn[]): ErasureParticipant => ({
  name,
  columns,
  anonymise: () => Promise.resolve([]),
  hardDelete: () => Promise.resolve([]),
});

const ACCOUNTS = [
  fk('accounts', 'person_id', 'people', 'id'),
  fk('account_roles', 'person_id', 'accounts', 'person_id'),
  fk('sessions', 'person_id', 'accounts', 'person_id'),
];

describe('personLinkedColumns', () => {
  it('finds a direct reference and a column that references a person-linked column', () => {
    expect([...personLinkedColumns(ACCOUNTS)].sort()).toEqual([
      'account_roles.person_id',
      'accounts.person_id',
      'sessions.person_id',
    ]);
  });

  it('follows a chain of any length, whatever order the foreign keys come in', () => {
    const chain = [
      fk('c', 'b_pid', 'b', 'a_pid'),
      fk('b', 'a_pid', 'a', 'person_id'),
      fk('a', 'person_id', 'people', 'id'),
      fk('x', 'unrelated_id', 'y', 'id'),
    ];
    expect([...personLinkedColumns(chain)].sort()).toEqual(['a.person_id', 'b.a_pid', 'c.b_pid']);
  });

  it('does not loop on a cycle and ignores a table that never reaches a person', () => {
    const cycle = [fk('a', 'b_id', 'b', 'id'), fk('b', 'a_id', 'a', 'id')];
    expect([...personLinkedColumns(cycle)]).toEqual([]);
  });
});

describe('checkCoverage', () => {
  const accounts = participant('accounts', [
    { table: 'accounts', column: 'person_id', kind: 'subject' },
    { table: 'account_roles', column: 'person_id', kind: 'subject' },
    { table: 'sessions', column: 'person_id', kind: 'subject' },
  ]);

  it('passes when every person-linked column is declared', () => {
    expect(checkCoverage(ACCOUNTS, [accounts])).toEqual([]);
  });

  it('names the table and column of an undeclared direct reference', () => {
    expect(
      checkCoverage([...ACCOUNTS, fk('attendance', 'student_id', 'people', 'id')], [accounts]),
    ).toEqual(['attendance.student_id refers to a person and no erasure participant declares it']);
  });

  it('names an undeclared transitive column', () => {
    const partial = participant('accounts', [
      { table: 'accounts', column: 'person_id', kind: 'subject' },
      { table: 'sessions', column: 'person_id', kind: 'subject' },
    ]);
    expect(checkCoverage(ACCOUNTS, [partial])).toEqual([
      'account_roles.person_id refers to a person and no erasure participant declares it',
    ]);
  });

  it('accepts actor and reference kinds, and declared columns that have no foreign key', () => {
    const history = participant('history', [
      { table: 'attendance', column: 'student_id', kind: 'subject', freeText: ['comment'] },
      { table: 'attendance', column: 'marked_by', kind: 'actor' },
      { table: 'audit_log', column: 'actor_id', kind: 'reference' },
    ]);
    expect(
      checkCoverage(
        [
          fk('attendance', 'student_id', 'people', 'id'),
          fk('attendance', 'marked_by', 'people', 'id'),
        ],
        [history],
      ),
    ).toEqual([]);
  });

  it('refuses a column declared by two participants', () => {
    const duplicate = participant('other', [
      { table: 'accounts', column: 'person_id', kind: 'subject' },
    ]);
    expect(checkCoverage(ACCOUNTS, [accounts, duplicate])).toEqual([
      'accounts.person_id is declared by both accounts and other: one participant owns a column',
    ]);
  });

  it('reports every problem, sorted, in one run', () => {
    expect(checkCoverage([fk('z', 'p', 'people', 'id'), fk('a', 'p', 'people', 'id')], [])).toEqual(
      [
        'a.p refers to a person and no erasure participant declares it',
        'z.p refers to a person and no erasure participant declares it',
      ],
    );
  });
});
