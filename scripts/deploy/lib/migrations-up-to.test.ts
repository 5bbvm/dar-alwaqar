import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { migrationsAfter } from './migrations-up-to.ts';

const sha = (text: string) => createHash('sha256').update(text).digest('hex');
const FILES = new Map([
  ['0001_a.sql', 'CREATE TABLE a (x);\n'],
  ['0002_b.sql', 'CREATE TABLE b (x);\n'],
  ['0003_c.sql', 'CREATE TABLE c (x);\n'],
  ['README.md', 'notes'],
  ['migrations.lock.json', '{}'],
]);
const lockOf = (files: ReadonlyMap<string, string>) =>
  JSON.stringify({
    version: 1,
    migrations: [...files.keys()]
      .filter((name) => name.endsWith('.sql'))
      .sort()
      .map((name) => ({ name, sha256: sha(files.get(name) ?? '') })),
  });
const LOCK = lockOf(FILES);

describe('migrationsAfter', () => {
  it('lists the migrations after the chosen one, in order', () => {
    expect(migrationsAfter(FILES, LOCK, '0001')).toEqual(['0002_b.sql', '0003_c.sql']);
    expect(migrationsAfter(FILES, LOCK, '0003')).toEqual([]);
  });

  it('hashes with line endings normalised, as the lock does', () => {
    const crlf = new Map(FILES).set('0001_a.sql', 'CREATE TABLE a (x);\r\n');
    expect(migrationsAfter(crlf, LOCK, '0002')).toEqual(['0003_c.sql']);
  });

  it.each([
    ['an unknown number', FILES, LOCK, '0004', 'no migration 0004'],
    ['a name instead of a number', FILES, LOCK, '0001_a', 'no migration'],
    [
      'an edited migration',
      new Map(FILES).set('0002_b.sql', 'DROP TABLE a;'),
      LOCK,
      '0001',
      '0002_b.sql does not match',
    ],
    [
      'an unlocked migration',
      new Map(FILES).set('0004_d.sql', 'x'),
      LOCK,
      '0001',
      'differ in number',
    ],
    ['a lock that is not JSON', FILES, '{', '0001', 'not JSON'],
    ['a lock without migrations', FILES, '{}', '0001', 'has no migrations'],
  ])('refuses %s', (_label, files, lock, upTo, message) => {
    expect(() => migrationsAfter(files, lock, upTo)).toThrow(message);
  });
});
