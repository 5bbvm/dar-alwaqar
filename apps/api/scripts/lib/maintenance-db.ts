// The database a maintenance command works on (D-084, D-097, D-106): the local one through wrangler,
// or a deployed one through D1's REST API (`remote-d1.ts`). The commands build guarded statements and
// never know which one they hold. Maintenance tooling, not request code.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SqlStatement } from '../../src/platform/db/sql.ts';
import {
  type Exec,
  renderStatement,
  resultRows,
  runLocalD1,
  type WranglerTarget,
} from './local-d1.ts';

/** A refusal whose message is safe to show: it never holds a response body, an ID or a secret. */
export class RemoteError extends Error {
  override readonly name = 'RemoteError';
}

export type Row = Record<string, unknown>;

export interface MaintenanceDb {
  /** The rows of one read. */
  query(statement: SqlStatement): Promise<Row[]>;
  /**
   * Sends the statements in order as one request. Nothing may rely on them being one transaction:
   * callers guard every statement and confirm the stored state afterwards.
   */
  apply(statements: readonly SqlStatement[]): Promise<void>;
  /** How much one request may carry when many rows are written at once (D-130). */
  readonly bulk: { readonly textBytes: number; readonly statements: number };
  /** How long to wait before each confirming read (a lost connection can hide a late commit). */
  readonly confirmDelaysMs: readonly number[];
}

const isRow = (value: unknown): value is Row =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function toRows(values: readonly unknown[]): Row[] {
  if (!values.every(isRow)) throw new Error('Unexpected rows in the database output.');
  return [...values];
}

/** The local database, through `wrangler d1 execute --local` (D-097). */
export function localDb(target: WranglerTarget, exec?: Exec): MaintenanceDb {
  return {
    // The text is written into the statement, which may have 100 KB; quotes are doubled.
    bulk: { textBytes: 40_000, statements: 50 },
    confirmDelaysMs: [0],
    query: async (statement) =>
      toRows(
        resultRows(
          runLocalD1(target, ['--command', renderStatement(statement).slice(0, -1)], exec),
        ),
      ),
    apply: async (statements) => {
      const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-maintenance-'));
      try {
        const file = join(folder, 'run.sql');
        // 0600 on POSIX; on Windows the per-user temporary folder's permissions keep it private.
        writeFileSync(file, `${statements.map(renderStatement).join('\n')}\n`, { mode: 0o600 });
        runLocalD1(target, ['--file', file], exec);
      } finally {
        rmSync(folder, { recursive: true, force: true });
      }
    },
  };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface Confirmation {
  readonly confirmed: boolean;
  readonly problem?: string;
}

/**
 * Applies the statements, then reads until `accept` confirms the stored state or the attempts run
 * out. A failed request is not proof that nothing was stored, so it never skips the reads; only a
 * confirmed state counts. `problem` says why the request failed, in words that are safe to show:
 * wrangler's own error text may quote SQL, so a local failure gets a fixed phrase.
 */
export async function applyAndConfirm(
  db: MaintenanceDb,
  statements: readonly SqlStatement[],
  check: SqlStatement,
  accept: (row: Row) => Promise<boolean>,
  sleep: (ms: number) => Promise<void> = wait,
): Promise<Confirmation> {
  let problem: string | undefined;
  try {
    await db.apply(statements);
  } catch (error) {
    // Unknown outcome: the confirming reads decide.
    problem =
      error instanceof RemoteError
        ? error.message
        : 'The local database command reported a failure.';
  }
  for (const delay of db.confirmDelaysMs) {
    if (delay > 0) await sleep(delay);
    let rows: Row[];
    try {
      rows = await db.query(check);
    } catch {
      continue;
    }
    const [row] = rows;
    if (rows.length === 1 && row !== undefined && (await accept(row))) {
      return { confirmed: true };
    }
  }
  return { confirmed: false, ...(problem === undefined ? {} : { problem }) };
}
