// A deployed environment's D1 database for the account holder's operator commands (D-104 answer 10,
// D-106), through D1's REST API instead of wrangler: no SQL file is written or uploaded, nothing is
// put on a command line, and the token stays in this process.
//
// Text values are always bound, so names and hashes stay out of D1's query insights, which keep the
// SQL text but not bound values. Integers and NULL are written as literals: the API binds strings, and
// an integer compared with a bound string in an expression without affinity is always smaller, which
// would silently switch off a time guard.
import { readdirSync } from 'node:fs';
import { unstable_readConfig } from 'wrangler';
import { type SqlStatement, sql } from '../../src/platform/db/sql.ts';
import { renderLiteral } from './local-d1.ts';
import { type MaintenanceDb, RemoteError, type Row, toRows } from './maintenance-db.ts';

export const OPERATOR_ENVIRONMENTS = ['staging', 'production'] as const;
export type OperatorEnvironment = (typeof OPERATOR_ENVIRONMENTS)[number];

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 30_000;
/** Cloudflare takes 1,200 requests in five minutes, then blocks the account's API for five: stay below. */
export const SPACING_MS = 300;
const MAX_BLOCK_MS = 6 * 60_000;
const ATTEMPTS = 3;
export const MAX_CLOCK_SKEW_MS = 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const LOCAL_ID = '00000000-0000-0000-0000-000000000000';

export { RemoteError };

export function parseEnvironment(value: string): OperatorEnvironment {
  const found = OPERATOR_ENVIRONMENTS.find((name) => name === value);
  if (found === undefined) throw new RemoteError('--remote takes staging or production.');
  return found;
}

/**
 * Settings that could weaken, redirect or print the token's connection. The requests run in this
 * process, so an inherited value would apply to them. The proxy variables matter although Node
 * ignores them by default: importing wrangler installs a proxy agent that reads them.
 */
const UNSAFE_SETTINGS = new Set([
  'NODE_TLS_REJECT_UNAUTHORIZED',
  'NODE_OPTIONS',
  'NODE_EXTRA_CA_CERTS',
  'NODE_USE_ENV_PROXY',
  'NODE_USE_SYSTEM_CA',
  'NODE_DEBUG',
  'HTTP_PROXY',
  'HTTPS_PROXY',
  'ALL_PROXY',
]);

export function assertSafeProcess(
  env: NodeJS.ProcessEnv,
  execArgv: readonly string[] = process.execArgv,
): void {
  const found = Object.keys(env).filter(
    (name) => UNSAFE_SETTINGS.has(name.toUpperCase()) && (env[name] ?? '') !== '',
  );
  if (found.length > 0) throw new RemoteError(`Unset ${found.join(', ')} first.`);
  if (execArgv.length > 0) throw new RemoteError('Run this command without Node options.');
}

export function parseAccountId(value: string): string {
  if (!/^[0-9a-f]{32}$/.test(value)) {
    throw new RemoteError('The account ID is 32 lowercase hex characters.');
  }
  return value;
}

export function parseToken(value: string): string {
  if (!/^[A-Za-z0-9_-]{20,200}$/.test(value)) {
    throw new RemoteError('That does not look like an API token.');
  }
  return value;
}

/** The environment's database ID, from the committed configuration and never from input. */
export function databaseIdOf(config: string, environment: OperatorEnvironment): string {
  const ids = new Map(
    OPERATOR_ENVIRONMENTS.map((env) => {
      const { d1_databases: databases } = unstable_readConfig(
        { config, env },
        { hideWarnings: true },
      );
      return [env, databases.filter(({ binding }) => binding === 'DB').map((d) => d.database_id)];
    }),
  );
  const [id, ...more] = ids.get(environment) ?? [];
  if (id === undefined || more.length > 0 || !UUID.test(id) || id === LOCAL_ID) {
    throw new RemoteError(`env.${environment} has no usable DB database ID.`);
  }
  if (new Set([...ids.values()].flat()).size !== OPERATOR_ENVIRONMENTS.length) {
    throw new RemoteError('Staging and production must have different database IDs.');
  }
  return id;
}

/** This checkout's migration files, in the order they apply. */
export const migrationNames = (folder: string): string[] =>
  readdirSync(folder)
    .filter((name) => name.endsWith('.sql'))
    .sort();

/** Text stays bound; integers and NULL become literals (see the top of this file). */
export function toRemote(statement: SqlStatement): { sql: string; params: string[] } {
  const params: string[] = [];
  let index = 0;
  const text = statement.text.replaceAll('?', () => {
    if (index >= statement.params.length) throw new Error('Fewer values than placeholders.');
    const value = statement.params[index++] ?? null;
    if (typeof value !== 'string') return renderLiteral(value);
    renderLiteral(value); // the same refusal of control characters as the local path
    params.push(value);
    return '?';
  });
  if (index !== statement.params.length) throw new Error('More values than placeholders.');
  return { sql: text, params };
}

/** Cloudflare's integer error codes; its messages are never shown, because they may quote data. */
function codesOf(body: unknown): string {
  const errors = (body as { errors?: unknown } | null)?.errors;
  const codes = (Array.isArray(errors) ? errors : [])
    .map((error: unknown) => (error as { code?: unknown } | null)?.code)
    .filter((code) => Number.isSafeInteger(code));
  return codes.length === 0 ? '' : `, code ${codes.join(', ')}`;
}

export interface RemoteOptions {
  readonly accountId: string;
  readonly databaseId: string;
  readonly token: string;
  /** Injectable so tests see exactly what would be sent. */
  readonly fetch?: typeof fetch;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
  /** Says a sentence to the operator. */
  readonly tell?: (text: string) => void;
}

/** How long a 429 asks to wait, in ms; a header that cannot be read counts as the whole block. */
function blockedFor(response: Response): number {
  const seconds = Number(response.headers.get('retry-after') ?? Number.NaN);
  return Number.isSafeInteger(seconds) && seconds >= 0
    ? Math.min((seconds + 1) * 1_000, MAX_BLOCK_MS)
    : MAX_BLOCK_MS;
}

export function remoteDb(options: RemoteOptions): MaintenanceDb {
  const send = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms) => new Promise<void>((done) => setTimeout(done, ms)));
  const tell = options.tell ?? ((text) => void process.stderr.write(text));
  let next = 0;

  /** One request, spaced from the last. One refused for its number was not run, so it is sent again. */
  async function post(body: string): Promise<Response> {
    for (let attempt = 1; ; attempt += 1) {
      const early = next - now();
      if (early > 0) await sleep(early);
      next = now() + SPACING_MS;
      const response = await send(url, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body,
      });
      if (response.status !== 429 || attempt === ATTEMPTS) return response;
      await response.body?.cancel();
      const wait = blockedFor(response);
      tell(
        `Cloudflare asked us to wait up to ${Math.ceil(wait / 60_000)} minutes. Leave this window open; it goes on by itself.\n`,
      );
      await sleep(wait);
    }
  }

  const url = `${API}/accounts/${parseAccountId(options.accountId)}/d1/database/${options.databaseId}/query`;
  const token = parseToken(options.token);

  async function run(statements: readonly SqlStatement[]): Promise<Row[][]> {
    let status = 0;
    let body: unknown;
    try {
      const response = await post(JSON.stringify({ batch: statements.map(toRemote) }));
      status = response.status;
      body = await response.json();
    } catch {
      throw new RemoteError(
        status === 0
          ? 'The database request failed or timed out.'
          : `The database answered ${status} with no readable result.`,
      );
    }
    const result = (body as { result?: unknown } | null)?.result;
    const complete =
      status === 200 &&
      (body as { success?: unknown } | null)?.success === true &&
      Array.isArray(result) &&
      result.length === statements.length &&
      result.every((item: unknown) => (item as { success?: unknown } | null)?.success === true);
    if (!complete) {
      throw new RemoteError(`The database refused the request (${status}${codesOf(body)}).`);
    }
    return result.map((item: unknown) => {
      const rows = (item as { results?: unknown }).results ?? [];
      if (!Array.isArray(rows)) throw new RemoteError('The database answered in a new format.');
      return toRows(rows);
    });
  }

  return {
    // One bound text may have 2 MB; the size of a request is not documented.
    bulk: { textBytes: 500_000, statements: 1 },
    // A request cut off on the way back may still commit; three reads over 15 seconds.
    confirmDelaysMs: [0, 5_000, 10_000],
    query: async (statement) => (await run([statement]))[0] ?? [],
    apply: async (statements) => {
      await run(statements);
    },
  };
}

const PROBE = '00000001';

/**
 * Refuses before any change unless the API binds text as text (the guards and login codes depend on
 * it), the clocks agree (break-glass compares them), and the database has exactly this checkout's
 * migrations.
 */
export async function preflight(
  db: MaintenanceDb,
  expectedMigrations: readonly string[],
  now: () => number = Date.now,
): Promise<void> {
  const ask = async () => {
    const before = now();
    const [probe] = await db.query(
      sql`SELECT typeof(${PROBE}) AS t, ${PROBE} AS v, CAST(strftime('%s', 'now') AS INTEGER) * 1000 AS now`,
    );
    return { probe, before, after: now() };
  };
  let answer = await ask();
  // An answer that took long, such as after a 429, says little about the clocks: ask once more.
  if (answer.after - answer.before > MAX_CLOCK_SKEW_MS) answer = await ask();
  const { probe, before, after } = answer;
  if (after - before > MAX_CLOCK_SKEW_MS) {
    throw new RemoteError(
      'The database answers too slowly to compare the clocks; try again later.',
    );
  }
  if (probe?.['t'] !== 'text' || probe['v'] !== PROBE) {
    throw new RemoteError('The database API does not bind text as expected; nothing was changed.');
  }
  const remote = probe['now'];
  // The database's clock has whole seconds, hence the extra second below.
  if (
    typeof remote !== 'number' ||
    remote < before - MAX_CLOCK_SKEW_MS - 1_000 ||
    remote > after + MAX_CLOCK_SKEW_MS
  ) {
    throw new RemoteError("This computer's clock differs from the database's by over a minute.");
  }
  const applied = (await db.query(sql`SELECT name FROM d1_migrations ORDER BY name`)).map(
    (row) => row['name'],
  );
  if (
    applied.length !== expectedMigrations.length ||
    applied.some((name, index) => name !== expectedMigrations[index])
  ) {
    throw new RemoteError(
      "The database's migrations differ from this checkout's; update one of them first.",
    );
  }
}
