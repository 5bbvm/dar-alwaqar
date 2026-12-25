import { describe, expect, it } from 'vitest';
import { backupKey, backupTime, encodeBackup, unclassifiedTables } from './model/format.ts';

const content = (rows: Record<string, unknown>[]) => ({
  environment: 'staging',
  takenAt: 1,
  migrations: ['0001_x.sql'],
  tables: [
    { name: 't', columns: ['id', 'note'], rows },
    { name: 'empty', columns: ['a'], rows: [] },
  ],
});

describe('encodeBackup', () => {
  it('writes the header, one array per row and the total', () => {
    const { text, rows } = encodeBackup(
      content([
        { id: 1, note: 'a\nb' },
        { id: 2, note: null },
      ]),
    );
    expect(text).toBe(
      [
        '{"format":1,"environment":"staging","takenAt":1,"migrations":["0001_x.sql"],"tables":[{"name":"t","columns":["id","note"],"rows":2},{"name":"empty","columns":["a"],"rows":0}]}',
        '[1,"a\\nb"]',
        '[2,null]',
        '{"end":true,"rows":2}',
        '',
      ].join('\n'),
    );
    expect(rows).toBe(2);
  });

  it('keeps a column the list does not know, and reports the table', () => {
    const { text, changedTables } = encodeBackup(content([{ id: 1, note: 'a', added: 'kept' }]));
    expect(text).toContain('"columns":["id","note","added"]');
    expect(text).toContain('[1,"a","kept"]');
    expect(changedTables).toEqual(['t']);
    expect(encodeBackup(content([{ id: 1 }])).changedTables).toEqual(['t']);
    // The same columns in another order are the same table.
    expect(encodeBackup(content([{ note: 'a', id: 1 }])).changedTables).toEqual([]);
  });

  it.each([
    ['a control character', 'a\u0000b'],
    ['a line break', 'a\nb'],
    ['a delete character', 'a\u007fb'],
    ['a fraction', 1.5],
    ['an integer JavaScript cannot hold', 2 ** 53],
    ['bytes', [1, 2]],
  ])('counts %s as a value a restore would refuse', (_, note) => {
    expect(encodeBackup(content([{ id: 1, note }])).unrestorableValues).toBe(1);
  });

  it('accepts Arabic text, quotes, the largest safe integer and null', () => {
    const rows = ['قرآن "x" \\', Number.MAX_SAFE_INTEGER, null].map((note) => ({ id: 1, note }));
    expect(encodeBackup(content(rows)).unrestorableValues).toBe(0);
  });
});

describe('the backup key', () => {
  it('carries the time to the second in fixed-width UTC, so keys sort by time', () => {
    const at = Date.UTC(2026, 0, 2, 3, 4, 5, 678);
    const key = backupKey(at, 'abcdef0123456789');
    expect(key).toBe('exports/v1/2026-01-02T03-04-05Z-abcdef01.age');
    expect(backupTime(key)).toBe(Date.UTC(2026, 0, 2, 3, 4, 5));
    expect(backupKey(at + 1_000, '0'.repeat(8)) > key).toBe(true);
  });

  it.each([
    'exports/v1/x.age',
    'exports/v1/2026-13-02T03-04-05Z-abcdef01.age',
    'exports/v1/2026-01-02T03-04-05Z-abcdef01.age.txt',
    'other/2026-01-02T03-04-05Z-abcdef01.age',
  ])('refuses %s', (key) => {
    expect(backupTime(key)).toBeNull();
  });
});

it('ignores the tables SQLite and D1 keep, and names any other unknown one', () => {
  expect(
    unclassifiedTables(['people', 'sessions', 'sqlite_sequence', '_cf_KV', 'd1_migrations', 'new']),
  ).toEqual(['new']);
});
