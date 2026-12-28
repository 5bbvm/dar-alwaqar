// Judges what wrangler reported about the remote account (T0.8a plan §3.2, §3.3). Wrangler runs in its
// own workflow step and writes its output to a file; these functions only read text, so the token
// never reaches this code. Every unrecognised shape fails closed.

export class RemoteError extends Error {
  override readonly name = 'RemoteError';
}

/** The rows of `wrangler d1 execute --json` for a single statement. */
export function d1Rows(output: string): readonly Record<string, unknown>[] {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    throw new RemoteError('the d1 output is not JSON');
  }
  if (!Array.isArray(value) || value.length !== 1) {
    throw new RemoteError('the d1 output is not one statement result');
  }
  const [result] = value as unknown[];
  const record = result as { success?: unknown; results?: unknown } | null;
  if (record === null || typeof record !== 'object' || record.success !== true) {
    throw new RemoteError('the d1 statement did not succeed');
  }
  if (!Array.isArray(record.results)) throw new RemoteError('the d1 output has no rows');
  const rows = record.results as unknown[];
  if (!rows.every((row) => row !== null && typeof row === 'object' && !Array.isArray(row))) {
    throw new RemoteError('the d1 rows are not objects');
  }
  return rows as Record<string, unknown>[];
}

export interface MigrationState {
  readonly pending: readonly string[];
  /** Applied names the checkout does not have: the database is ahead of the code. */
  readonly unknown: readonly string[];
}

/** Compares `SELECT name FROM d1_migrations` with the checkout's migration files. */
export function migrationState(output: string, local: readonly string[]): MigrationState {
  const applied = d1Rows(output).map((row) => {
    if (typeof row['name'] !== 'string') throw new RemoteError('a d1_migrations row has no name');
    return row['name'];
  });
  const appliedSet = new Set(applied);
  const localSet = new Set(local);
  return {
    pending: local.filter((name) => !appliedSet.has(name)),
    unknown: applied.filter((name) => !localSet.has(name)),
  };
}

/** The row count of `SELECT COUNT(*) AS n FROM password_blocklist`. */
export function blocklistCount(output: string): number {
  const rows = d1Rows(output);
  const n = rows[0]?.['n'];
  if (rows.length !== 1 || typeof n !== 'number' || !Number.isInteger(n) || n < 0) {
    throw new RemoteError('the blocklist count is not a whole number');
  }
  return n;
}

/**
 * Whether `wrangler deployments list --name dar-alwaqar-api --json` says the Worker does not exist.
 * Only Cloudflare's "script not found" error (code 10007) with a failing exit passes; a listed
 * deployment, an authentication error or anything unrecognised fails (D-093's detective check).
 */
export function topLevelAbsent(output: string, exitCode: number): boolean {
  // An unreadable exit code (NaN) is not a failing exit.
  if (!(exitCode > 0)) return false;
  return /\[code: 10007\]/.test(output);
}

/**
 * What a wrangler command answered, for a public log: its exit code, Cloudflare's error codes and,
 * for a JSON list, only its length. Never the output itself: a deployment names its author.
 */
export function answerSummary(output: string, exitCode: number): string {
  const codes = [...new Set([...output.matchAll(/\[code: (\d+)\]/g)].map((match) => match[1]))];
  const parts = [
    `exit code ${exitCode}`,
    codes.length === 0 ? 'no error code' : `error code ${codes.join(', ')}`,
  ];
  try {
    const value: unknown = JSON.parse(output);
    if (Array.isArray(value)) parts.push(`a list of ${value.length}`);
  } catch {
    // Not JSON: the exit and error codes are all there is to say.
  }
  return parts.join(', ');
}

export type AccessVerdict = 'access' | 'not-access';

/**
 * Whether an unauthenticated request was answered by Cloudflare Access (T0.8a plan §3.6): a redirect
 * to the team's `*.cloudflareaccess.com` login. A 403 passes only with Access's own marker, recorded
 * on the first real run (T0.8b); until then a 403 fails.
 */
export function accessVerdict(
  status: number,
  location: string | null,
  accessForbiddenMarker?: (body: string) => boolean,
  body = '',
): AccessVerdict {
  if (status === 302) {
    if (location === null) return 'not-access';
    try {
      const url = new URL(location);
      return url.protocol === 'https:' && url.hostname.endsWith('.cloudflareaccess.com')
        ? 'access'
        : 'not-access';
    } catch {
      return 'not-access';
    }
  }
  if (status === 403 && accessForbiddenMarker !== undefined && accessForbiddenMarker(body)) {
    return 'access';
  }
  return 'not-access';
}

/**
 * Proof 1 (T0.8a plan §3.4): a bare deploy must be refused by wrangler on the client, before any
 * upload, because the never-deployed top-level Worker lacks its required secrets (S2).
 */
export function bareDeployRefused(output: string, exitCode: number): boolean {
  // wrangler 4.169.0: "The following required secrets have not been set: …\nThis Worker does not
  // exist yet, so secrets cannot be set in advance …" (wrangler-dist, the deploy path).
  return (
    exitCode !== 0 &&
    output.includes('The following required secrets have not been set') &&
    output.includes('This Worker does not exist yet')
  );
}

/**
 * Proof 2: a version whose configuration fails the Worker's startup check must be refused by
 * Cloudflare's upload validation (the Worker throws at global scope). The exact code is pinned once
 * the first run shows it; until then only a startup-validation refusal passes.
 */
export function invalidVersionRefused(output: string, exitCode: number): boolean {
  return (
    exitCode !== 0 &&
    // The Worker's own startup refusal (ConfigError, D-058), naming the field the proof breaks.
    output.includes('Invalid configuration:') &&
    output.includes('APP_ORIGIN') &&
    !/\[code: (?:10000|9106|9109)\]/.test(output)
  );
}

/** The Time Travel bookmark from `wrangler d1 time-travel info --json` (D-092 item 2). */
export function bookmarkOf(output: string): string {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    throw new RemoteError('the time-travel output is not JSON');
  }
  const bookmark = (value as { bookmark?: unknown } | null)?.bookmark;
  if (typeof bookmark !== 'string' || !/^[0-9a-f-]{8,128}$/.test(bookmark)) {
    throw new RemoteError('the time-travel output holds no bookmark');
  }
  return bookmark;
}

/** How recent the erasure preview or reconciliation must be to prove the Worker ran closed (D-110). */
export const CLOSED_PROOF_MS = 6 * 60 * 60 * 1000;

/**
 * Whether the remote database proves the service is closed (D-107, D-110): its newest finished
 * erasure preview or reconciliation, which the Worker carries out only while closed, ended within the
 * last 6 hours. The workflow cannot ask the live app, which answers through Cloudflare Access.
 */
export function closedProven(output: string, now: number): boolean {
  const rows = d1Rows(output);
  if (rows.length !== 1) return false;
  const at = rows[0]?.['finished_at'];
  return (
    typeof at === 'number' && Number.isSafeInteger(at) && at <= now && at > now - CLOSED_PROOF_MS
  );
}

/** The bookmarks of `wrangler d1 time-travel restore --json`: the restore point and the undo point. */
export function restoredBookmarks(output: string): { bookmark: string; previous: string } {
  let value: unknown;
  try {
    value = JSON.parse(output);
  } catch {
    throw new RemoteError('the time-travel restore output is not JSON');
  }
  const { bookmark, previous_bookmark: previous } =
    (value as { bookmark?: unknown; previous_bookmark?: unknown } | null) ?? {};
  const valid = (text: unknown): text is string =>
    typeof text === 'string' && /^[0-9a-f-]{8,128}$/.test(text);
  if (!valid(bookmark) || !valid(previous)) {
    throw new RemoteError('the time-travel restore output holds no bookmarks');
  }
  return { bookmark, previous };
}
