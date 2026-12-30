import { describe, expect, it } from 'vitest';
import {
  backupFolder,
  encodeRow,
  knownColumns,
  parseBackupKey,
  partName,
  unclassifiedTables,
} from './model/format.ts';

describe('encodeRow', () => {
  it('writes the values in the order of the columns, one line a row', () => {
    const row = { note: 'a\nb', id: 1, none: null };
    expect(encodeRow(['id', 'note', 'none'], row).line).toBe('[1,"a\\nb",null]\n');
  });

  it.each([
    ['a NUL', 'a\u0000b'],
    ['half a character', '\ud800'],
    ['a fraction', 1.5],
    ['an integer JavaScript cannot hold', 2 ** 53],
    ['bytes', [1, 2]],
    ['a missing value', undefined],
  ])('counts %s as a value a restore would refuse', (_, note) => {
    expect(encodeRow(['id', 'note'], { id: 1, note }).unrestorable).toBe(1);
  });

  it('accepts Arabic text, quotes, line breaks and other control characters, the largest safe integer and null', () => {
    for (const note of ['قرآن "x" \\', 'a\n\t\u0007\u007f\u0085b', Number.MAX_SAFE_INTEGER, null]) {
      expect(encodeRow(['note'], { note }).unrestorable).toBe(0);
    }
  });
});

it('knows a table by its columns, in any order', () => {
  const table = { name: 't', columns: ['id', 'note'] };
  expect(knownColumns(table, ['note', 'id'])).toBe(true);
  expect(knownColumns(table, ['id'])).toBe(false);
  expect(knownColumns(table, ['id', 'note', 'added'])).toBe(false);
});

describe('the keys', () => {
  it('carry the time to the second in fixed-width UTC', () => {
    const at = Date.UTC(2026, 0, 2, 3, 4, 5, 678);
    const folder = backupFolder(at, 'abcdef0123456789');
    expect(folder).toBe('exports/v2/2026-01-02T03-04-05Z-abcdef01/');
    expect(parseBackupKey(`${folder}manifest.json`)).toEqual({
      takenAt: Date.UTC(2026, 0, 2, 3, 4, 5),
      folder,
      fileName: '2026-01-02T03-04-05Z-abcdef01.tar',
    });
    expect(partName(7)).toBe('part-0007.age');
  });

  it('still name a file of version 1', () => {
    expect(parseBackupKey('exports/v1/2026-01-02T03-04-05Z-abcdef01.age')).toEqual({
      takenAt: Date.UTC(2026, 0, 2, 3, 4, 5),
      folder: null,
      fileName: '2026-01-02T03-04-05Z-abcdef01.age',
    });
  });

  it.each([
    'exports/v1/x.age',
    'exports/v1/2026-13-02T03-04-05Z-abcdef01.age',
    'exports/v1/2026-01-02T03-04-05Z-abcdef01.age.txt',
    'other/2026-01-02T03-04-05Z-abcdef01.age',
    'exports/v2/2026-01-02T03-04-05Z-abcdef01.age',
    'exports/v2/2026-01-02T03-04-05Z-abcdef01/part-0001.age',
    'exports/v2/2026-01-02T03-04-05Z-abcdef01/x/manifest.json',
    'exports/v2/2026-02-30T25-04-05Z-abcdef01/manifest.json',
  ])('refuse %s', (key) => {
    expect(parseBackupKey(key)).toBeNull();
  });
});

it('ignores the tables SQLite and D1 keep, and names any other unknown one', () => {
  expect(
    unclassifiedTables(['people', 'sessions', 'sqlite_sequence', '_cf_KV', 'd1_migrations', 'new']),
  ).toEqual(['new']);
});
