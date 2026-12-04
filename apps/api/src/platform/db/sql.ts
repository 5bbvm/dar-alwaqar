// SQL statements whose values are always bound parameters (D-072). There is no way to build a
// statement from a plain string: the only constructor is the `sql` tag, so injection is a type error.

/** A value D1 can bind. Booleans are excluded so that 0/1 is always explicit. */
export type SqlValue = string | number | null | ArrayBuffer;

/** D1 rejects statements with more bound parameters than this. */
export const MAX_SQL_PARAMS = 100;

declare const brand: unique symbol;

/** A statement: SQL text with `?` placeholders and the values bound to them, in order. */
export interface SqlStatement {
  readonly text: string;
  readonly params: readonly SqlValue[];
  readonly [brand]: true;
}

const statements = new WeakSet<object>();

function make(text: string, params: readonly SqlValue[]): SqlStatement {
  if (params.length > MAX_SQL_PARAMS) {
    throw new RangeError(`A statement may bind at most ${MAX_SQL_PARAMS} parameters.`);
  }
  const statement = Object.freeze({ text, params: Object.freeze([...params]) }) as SqlStatement;
  statements.add(statement);
  return statement;
}

/** Whether a value was produced by `sql` (or `sql.join`), not forged as a plain object. */
export function isSqlStatement(value: unknown): value is SqlStatement {
  return typeof value === 'object' && value !== null && statements.has(value);
}

/**
 * Builds a statement. Each interpolated value becomes a `?` placeholder; an interpolated statement
 * (a fragment) is inlined with its own parameters. Identifiers can never be interpolated.
 */
export function sql(
  strings: TemplateStringsArray,
  ...values: readonly (SqlValue | SqlStatement)[]
): SqlStatement {
  let text = strings[0] ?? '';
  const params: SqlValue[] = [];
  values.forEach((value, index) => {
    if (isSqlStatement(value)) {
      text += value.text;
      params.push(...value.params);
    } else {
      text += '?';
      params.push(value);
    }
    text += strings[index + 1] ?? '';
  });
  return make(text, params);
}

/** Joins fragments with a separator, e.g. `sql.join(ids.map((id) => sql`${id}`), sql`, `)`. */
sql.join = (fragments: readonly SqlStatement[], separator: SqlStatement): SqlStatement => {
  if (!isSqlStatement(separator) || !fragments.every(isSqlStatement)) {
    throw new TypeError('Not a sql statement.');
  }
  let text = '';
  const params: SqlValue[] = [];
  fragments.forEach((fragment, index) => {
    if (index > 0) {
      text += separator.text;
      params.push(...separator.params);
    }
    text += fragment.text;
    params.push(...fragment.params);
  });
  return make(text, params);
};

/** A parenthesised placeholder list for `IN`, e.g. `sql`id IN ${sql.list(ids)}``. */
sql.list = (values: readonly SqlValue[]): SqlStatement => {
  if (values.length === 0) throw new RangeError('An IN list needs at least one value.');
  const inner = sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  );
  return make(`(${inner.text})`, inner.params);
};

/** Splits values into groups of at most `size`, to keep each statement under the parameter limit. */
export function chunk<T>(values: readonly T[], size: number): T[][] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('The chunk size must be >= 1.');
  const groups: T[][] = [];
  for (let start = 0; start < values.length; start += size) {
    groups.push(values.slice(start, start + size));
  }
  return groups;
}
