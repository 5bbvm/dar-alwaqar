import { describe, expect, it } from 'vitest';
import { isWriteStatement } from './harness.ts';

describe('isWriteStatement', () => {
  it.each([
    'INSERT INTO t (a) VALUES (?)',
    'UPDATE t SET a = ?',
    'DELETE FROM t',
    'REPLACE INTO t (a) VALUES (?)',
    'INSERT OR REPLACE INTO t (a) VALUES (?)',
    'WITH x AS (SELECT 1) UPDATE t SET a = (SELECT * FROM x)',
    'with x as (select 1) delete from t where a in x',
    'SELECT 1; UPDATE t SET a = 1',
    'INSERT INTO t SELECT a FROM u ON CONFLICT (a) DO UPDATE SET b = 1',
    'CREATE TABLE t (a INTEGER)',
    'DROP INDEX i',
    'ALTER TABLE t ADD COLUMN b INTEGER',
    'PRAGMA foreign_keys = OFF',
  ])('sees %s as a write', (text) => {
    expect(isWriteStatement(text)).toBe(true);
  });

  it.each([
    'SELECT a FROM t WHERE updated_at < ?',
    "SELECT 1 FROM t WHERE role = 'update' OR note = 'it''s a delete'",
    'WITH x AS (SELECT 1) SELECT * FROM x',
    'SELECT replace(a, ?, ?) FROM t',
    'SELECT created_at FROM pragma_foreign_key_list(?)',
  ])('sees %s as a read', (text) => {
    expect(isWriteStatement(text)).toBe(false);
  });
});
