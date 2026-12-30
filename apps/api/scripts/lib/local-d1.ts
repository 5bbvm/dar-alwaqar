// Shared by the maintenance commands (D-084, D-097): rendering guarded `sql` statements as literal
// SQL, the temporary-password generator, and the runner that executes them on the LOCAL D1 database
// only. The runner pins the target: `--local` is always passed, and `CLOUDFLARE_ENV` is removed from
// the child's environment so no wrangler environment can redirect it. Maintenance tooling, not
// request code.
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import type { SqlStatement, SqlValue } from '../../src/platform/db/sql.ts';

const PASSWORD_ALPHABET = [
  'ABCDEFGHJKLMNPQRSTUVWXYZ',
  'abcdefghijkmnopqrstuvwxyz',
  '23456789',
].join('');
const PASSWORD_LENGTH = 16;

/** 16 characters from an alphabet of 56 without look-alikes, by rejection sampling on bytes. */
export function generateTemporaryPassword(): string {
  const limit = 256 - (256 % PASSWORD_ALPHABET.length);
  let password = '';
  while (password.length < PASSWORD_LENGTH) {
    for (const byte of crypto.getRandomValues(new Uint8Array(PASSWORD_LENGTH * 2))) {
      if (byte < limit && password.length < PASSWORD_LENGTH) {
        password += PASSWORD_ALPHABET[byte % PASSWORD_ALPHABET.length];
      }
    }
  }
  return password;
}

/** An SQL literal for a bound value. Strings are quoted with doubled quotes; control characters are refused. */
export function renderLiteral(value: SqlValue): string {
  if (value === null) return 'NULL';
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new RangeError('Only integers are rendered.');
    return String(value);
  }
  if (typeof value !== 'string') throw new TypeError('Only text, integers and NULL are rendered.');
  if (/\p{Cc}/u.test(value) || !value.isWellFormed()) {
    throw new RangeError('A control character cannot be rendered into SQL.');
  }
  return `'${value.replaceAll("'", "''")}'`;
}

/** Inlines a statement's parameters. The statements here contain no `?` other than placeholders. */
export function renderStatement(statement: SqlStatement): string {
  let index = 0;
  const text = statement.text.replaceAll('?', () => {
    if (index >= statement.params.length) throw new Error('Fewer values than placeholders.');
    return renderLiteral(statement.params[index++] as SqlValue);
  });
  if (index !== statement.params.length) throw new Error('More values than placeholders.');
  return `${text};`;
}

export interface WranglerTarget {
  /** The folder holding wrangler's config (apps/api). */
  readonly cwd: string;
  /** `--persist-to` for the local state, or undefined for wrangler's default. */
  readonly persistTo?: string | undefined;
}

/** Runs a program with arguments and options; injectable so tests can see exactly what would run. */
export type Exec = (
  file: string,
  args: readonly string[],
  options: { cwd: string; env: NodeJS.ProcessEnv },
) => string;

const wranglerBin = join(
  dirname(createRequire(import.meta.url).resolve('wrangler')),
  '..',
  'bin',
  'wrangler.js',
);

const nodeExec: Exec = (file, args, options) =>
  execFileSync(file, args, {
    cwd: options.cwd,
    env: options.env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });

/**
 * `wrangler d1 execute DB --local [--persist-to] --json <args>`. The callers pass only `--command` or
 * `--file`; the database is always the local one of the default environment.
 */
export function runLocalD1(
  target: WranglerTarget,
  args: readonly string[],
  exec: Exec = nodeExec,
): string {
  const persist = target.persistTo === undefined ? [] : ['--persist-to', target.persistTo];
  const { CLOUDFLARE_ENV: _ignored, ...env } = process.env;
  return exec(
    process.execPath,
    [wranglerBin, 'd1', 'execute', 'DB', '--local', ...persist, '--json', ...args],
    { cwd: target.cwd, env: { ...env, WRANGLER_SEND_METRICS: 'false', CI: 'true' } },
  );
}

/** The rows of the first result of a `--json` output (after any log preamble). */
export function resultRows(output: string): unknown[] {
  const parsed: unknown = JSON.parse(output.slice(output.indexOf('[')));
  const first = Array.isArray(parsed)
    ? (parsed[0] as { results?: unknown } | undefined)
    : undefined;
  return Array.isArray(first?.results) ? first.results : [];
}

/** The first column of the first row of a `--json` result. */
export function firstValue(output: string): unknown {
  const row = resultRows(output)[0];
  return typeof row === 'object' && row !== null ? Object.values(row)[0] : undefined;
}
