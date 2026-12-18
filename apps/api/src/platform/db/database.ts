// The typed database that repositories receive (D-072). Only `SqlStatement`s reach D1, and every
// row is parsed with the repository's zod schema at this boundary.
import type { z } from 'zod';
import { isSqlStatement, type SqlStatement, type SqlValue } from './sql.ts';

/** The parts of a D1 prepared statement this layer uses (structural, so Node code can type-check). */
export interface D1PreparedLike {
  bind(...values: SqlValue[]): D1PreparedLike;
  all(): Promise<{ results: unknown[] }>;
  first(): Promise<unknown>;
  run(): Promise<{ meta: { changes: number } }>;
}

/** The parts of a D1 database binding this layer uses. */
export interface D1Like {
  prepare(query: string): D1PreparedLike;
  batch(statements: D1PreparedLike[]): Promise<unknown[]>;
}

/** A row did not match the repository's schema. Carries issue paths and codes, never values. */
export class RowShapeError extends Error {
  constructor(issues: readonly { readonly path: string; readonly code: string }[]) {
    super(`Unexpected row shape: ${issues.map((i) => `${i.path} (${i.code})`).join(', ')}`);
    this.name = 'RowShapeError';
  }
}

export type RawRow = Readonly<Record<string, unknown>>;

export interface Database {
  /** Every row, parsed with `row`. */
  all<T>(statement: SqlStatement, row: z.ZodType<T>): Promise<T[]>;
  /** The first row parsed with `row`, or null when there is none. */
  first<T>(statement: SqlStatement, row: z.ZodType<T>): Promise<T | null>;
  /** Runs a statement and returns the number of changed rows. */
  run(statement: SqlStatement): Promise<number>;
  /**
   * Reads every row of each statement in one transaction, unparsed: for the backup, which copies whole
   * tables and checks each value itself (D-108). Every other read uses `all` or `first`.
   */
  snapshot(statements: readonly SqlStatement[]): Promise<readonly (readonly RawRow[])[]>;
  /**
   * Runs the statements in order as one transaction: all of them apply, or none (D1 `batch`).
   * Returns the number of rows each statement changed, in order.
   */
  commit(statements: readonly SqlStatement[]): Promise<readonly number[]>;
}

function parseRow<T>(value: unknown, row: z.ZodType<T>): T {
  const result = row.safeParse(value);
  if (!result.success) {
    throw new RowShapeError(
      result.error.issues.map((issue) => ({
        path: issue.path.map(String).join('.') || '(row)',
        code: issue.code,
      })),
    );
  }
  return result.data;
}

/** `meta.changes` of one D1 batch result; 0 when the result has no such number. */
function changesOf(result: unknown): number {
  const meta = (result as { meta?: { changes?: unknown } } | null)?.meta;
  return typeof meta?.changes === 'number' ? meta.changes : 0;
}

export function createDatabase(d1: D1Like): Database {
  const prepare = (statement: SqlStatement): D1PreparedLike => {
    // The type already forbids raw SQL; this also refuses a forged object at runtime.
    if (!isSqlStatement(statement)) throw new TypeError('Not a sql statement.');
    return d1.prepare(statement.text).bind(...statement.params);
  };
  return {
    async all(statement, row) {
      const { results } = await prepare(statement).all();
      return results.map((value) => parseRow(value, row));
    },
    async first(statement, row) {
      const value = await prepare(statement).first();
      return value === null ? null : parseRow(value, row);
    },
    async run(statement) {
      const result = await prepare(statement).run();
      return result.meta.changes;
    },
    async snapshot(statements) {
      const results = await d1.batch(statements.map(prepare));
      return results.map((result) => {
        const rows = (result as { results?: unknown } | null)?.results;
        if (!Array.isArray(rows)) throw new TypeError('A batch result has no rows.');
        return rows as RawRow[];
      });
    },
    async commit(statements) {
      if (statements.length === 0) return [];
      const results = await d1.batch(statements.map(prepare));
      return results.map(changesOf);
    },
  };
}
