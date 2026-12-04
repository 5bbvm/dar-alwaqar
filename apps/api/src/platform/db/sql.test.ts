import { describe, expect, it } from 'vitest';
import { chunk, isSqlStatement, MAX_SQL_PARAMS, type SqlStatement, sql } from './sql.ts';

describe('sql', () => {
  it('turns every interpolated value into a bound placeholder', () => {
    const name = "x'; DROP TABLE people; --";
    const statement = sql`SELECT id FROM t WHERE name = ${name} AND age > ${7} AND note IS ${null}`;
    expect(statement.text).toBe('SELECT id FROM t WHERE name = ? AND age > ? AND note IS ?');
    expect(statement.params).toEqual([name, 7, null]);
  });

  it('inlines fragments with their parameters, in order', () => {
    const filter = sql`a = ${1} AND b = ${2}`;
    const statement = sql`SELECT * FROM t WHERE ${filter} AND c = ${3}`;
    expect(statement.text).toBe('SELECT * FROM t WHERE a = ? AND b = ? AND c = ?');
    expect(statement.params).toEqual([1, 2, 3]);
  });

  it('builds IN lists and joins', () => {
    const statement = sql`SELECT * FROM t WHERE id IN ${sql.list(['a', 'b', 'c'])}`;
    expect(statement.text).toBe('SELECT * FROM t WHERE id IN (?, ?, ?)');
    expect(statement.params).toEqual(['a', 'b', 'c']);
    const joined = sql.join([sql`x = ${1}`, sql`y = ${2}`], sql` OR `);
    expect(joined.text).toBe('x = ? OR y = ?');
    expect(sql.join([], sql`, `).text).toBe('');
    expect(() => sql.list([])).toThrow('An IN list needs at least one value.');
  });

  it(`refuses more than ${MAX_SQL_PARAMS} parameters, counting fragments`, () => {
    const values = Array.from({ length: MAX_SQL_PARAMS }, (_, index) => index);
    expect(sql`SELECT ${sql.list(values)}`.params).toHaveLength(MAX_SQL_PARAMS);
    expect(() => sql`SELECT ${sql.list(values)}, ${1}`).toThrow(RangeError);
  });

  it('produces frozen, recognisable statements that cannot be forged', () => {
    const statement = sql`SELECT 1`;
    expect(isSqlStatement(statement)).toBe(true);
    expect(isSqlStatement({ text: 'SELECT 1', params: [] })).toBe(false);
    expect(isSqlStatement(null)).toBe(false);
    expect(Object.isFrozen(statement)).toBe(true);
    expect(Object.isFrozen(statement.params)).toBe(true);
  });

  it('refuses forged fragments and separators at runtime', () => {
    const forged = { text: 'DROP TABLE t', params: [] } as unknown as SqlStatement;
    expect(() => sql.join([forged], sql`, `)).toThrow('Not a sql statement.');
    expect(() => sql.join([sql`a`], forged)).toThrow('Not a sql statement.');
  });

  it('rejects booleans and plain strings at the type level', () => {
    // @ts-expect-error booleans are not SQL values; 0 and 1 are written explicitly.
    sql`SELECT ${true}`;
    const forged = { text: 'SELECT 1', params: [] };
    // @ts-expect-error a plain object is not a statement.
    sql`SELECT ${forged}`;
  });
});

describe('chunk', () => {
  it('splits values into groups of at most the given size', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });

  it.each([0, -1, 1.5])('refuses the size %s', (size) => {
    expect(() => chunk([1], size)).toThrow('The chunk size must be >= 1.');
  });
});
