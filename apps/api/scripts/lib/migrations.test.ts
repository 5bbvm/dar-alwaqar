import { describe, expect, it } from 'vitest';
import {
  checkMigrations,
  formatLock,
  lockMigrations,
  type MigrationLock,
  migrationHash,
  parseLock,
} from './migrations.ts';

const A = 'CREATE TABLE a (id TEXT PRIMARY KEY);\n';
const B = 'CREATE TABLE b (id TEXT PRIMARY KEY);\n';

const files = (entries: Record<string, string>): Map<string, string> =>
  new Map(Object.entries(entries));

const locked = (entries: Record<string, string>): MigrationLock => ({
  version: 1,
  migrations: Object.entries(entries).map(([name, content]) => ({
    name,
    sha256: migrationHash(content),
  })),
});

describe('checkMigrations', () => {
  it('accepts an empty folder and a consistent lock', () => {
    expect(checkMigrations(files({}), locked({}))).toEqual([]);
    const both = { '0001_a.sql': A, '0002_b.sql': B };
    expect(checkMigrations(files(both), locked(both))).toEqual([]);
  });

  it('ignores line endings', () => {
    expect(
      checkMigrations(
        files({ '0001_a.sql': A.replaceAll('\n', '\r\n') }),
        locked({ '0001_a.sql': A }),
      ),
    ).toEqual([]);
  });

  it('rejects an edited migration', () => {
    expect(
      checkMigrations(files({ '0001_a.sql': `${A}-- edit\n` }), locked({ '0001_a.sql': A })),
    ).toEqual(['0001_a.sql: changed after it was locked (add a new migration instead)']);
  });

  it('rejects a removed migration', () => {
    expect(checkMigrations(files({}), locked({ '0001_a.sql': A }))).toEqual([
      '0001_a.sql: locked but missing (applied migrations are never removed)',
    ]);
  });

  it('rejects a renamed migration (missing plus unlocked)', () => {
    expect(checkMigrations(files({ '0001_x.sql': A }), locked({ '0001_a.sql': A }))).toEqual([
      '0001_a.sql: locked but missing (applied migrations are never removed)',
      '0001_x.sql: not locked (run pnpm --filter @dar-alwaqar/api migrations:lock)',
    ]);
  });

  it('rejects an unlocked migration', () => {
    expect(checkMigrations(files({ '0001_a.sql': A }), locked({}))).toEqual([
      '0001_a.sql: not locked (run pnpm --filter @dar-alwaqar/api migrations:lock)',
    ]);
  });

  it('rejects bad names and gaps in the numbering', () => {
    expect(
      checkMigrations(files({ '0001_a.sql': A, '0003_c.sql': B, 'x.sql': B }), {
        version: 1,
        migrations: [],
      }).filter((problem) => !problem.includes('not locked')),
    ).toEqual([
      '0003_c.sql: migrations are numbered consecutively from 0001',
      'x.sql: the name must match NNNN_lowercase_name.sql',
    ]);
  });

  it('rejects a lock whose order differs from the files', () => {
    const lock: MigrationLock = {
      version: 1,
      migrations: [...locked({ '0002_b.sql': B, '0001_a.sql': A }).migrations],
    };
    expect(checkMigrations(files({ '0001_a.sql': A, '0002_b.sql': B }), lock)).toEqual([
      '0002_b.sql: out of order with the lock',
      '0001_a.sql: out of order with the lock',
    ]);
  });
});

describe('lockMigrations', () => {
  it('appends new migrations and keeps existing entries', () => {
    const next = lockMigrations(
      files({ '0001_a.sql': A, '0002_b.sql': B }),
      locked({ '0001_a.sql': A }),
    );
    expect(next).toEqual(locked({ '0001_a.sql': A, '0002_b.sql': B }));
  });

  it('refuses when a locked migration changed', () => {
    expect(() =>
      lockMigrations(files({ '0001_a.sql': B, '0002_b.sql': B }), locked({ '0001_a.sql': A })),
    ).toThrow(/0001_a\.sql: changed after it was locked/);
  });

  it('refuses a new migration that sorts before a locked one', () => {
    expect(() =>
      lockMigrations(files({ '0001_a.sql': A, '0002_b.sql': B }), locked({ '0002_b.sql': B })),
    ).toThrow(/sorts before an already locked one/);
  });

  it('refuses a misnamed migration', () => {
    expect(() => lockMigrations(files({ 'a.sql': A }), locked({}))).toThrow(
      /a\.sql: the name must match/,
    );
  });
});

describe('the lock file', () => {
  it('round-trips through format and parse', () => {
    const lock = locked({ '0001_a.sql': A });
    expect(parseLock(formatLock(lock))).toEqual(lock);
    expect(formatLock(lock).endsWith('}\n')).toBe(true);
  });

  it.each([
    ['not an object', '1'],
    ['a wrong version', '{"version":2,"migrations":[]}'],
    ['a bad entry', '{"version":1,"migrations":[{"name":"0001_a.sql","sha256":"xyz"}]}'],
    ['a null entry', '{"version":1,"migrations":[null]}'],
    ['invalid JSON', '{'],
    [
      'a misnamed entry',
      `{"version":1,"migrations":[{"name":"a.sql","sha256":"${'0'.repeat(64)}"}]}`,
    ],
    [
      'a duplicate entry',
      `{"version":1,"migrations":[${['0001_a.sql', '0001_a.sql'].map((name) => `{"name":"${name}","sha256":"${'0'.repeat(64)}"}`).join(',')}]}`,
    ],
  ])('rejects %s', (_label, text) => {
    expect(() => parseLock(text)).toThrow('migrations.lock.json is malformed.');
  });
});
