// Opens the database a maintenance command asked for (D-106): the local one, or with `--remote` a
// deployed one, after the hidden account ID and token, the typed environment name and the preflight.
import type { WranglerTarget } from './local-d1.ts';
import { localDb, type MaintenanceDb } from './maintenance-db.ts';
import {
  assertSafeProcess,
  databaseIdOf,
  migrationNames,
  type OperatorEnvironment,
  parseAccountId,
  parseEnvironment,
  parseToken,
  preflight,
  RemoteError,
  remoteDb,
} from './remote-d1.ts';

export interface OperatorRequest {
  readonly local: WranglerTarget;
  /** The raw value of `--remote`, or undefined for the local database. */
  readonly remote: string | undefined;
  /** Absolute paths of wrangler.jsonc and the migrations folder. */
  readonly config: string;
  readonly migrations: string;
  readonly env: NodeJS.ProcessEnv;
  readonly askHidden: (question: string) => Promise<string>;
  readonly ask: (question: string) => Promise<string>;
  readonly fetch?: typeof fetch;
  readonly execArgv?: readonly string[];
}

export interface Operator {
  readonly db: MaintenanceDb;
  readonly environment: OperatorEnvironment | 'local';
}

export async function openOperator(request: OperatorRequest): Promise<Operator> {
  if (request.remote === undefined) return { db: localDb(request.local), environment: 'local' };
  if (request.local.persistTo !== undefined) {
    throw new RemoteError('--persist-to is for the local database only.');
  }
  const environment = parseEnvironment(request.remote);
  assertSafeProcess(request.env, request.execArgv);
  // Everything that can be refused without a secret is refused before one is typed.
  const databaseId = databaseIdOf(request.config, environment);
  const migrations = migrationNames(request.migrations);
  const accountId = parseAccountId(await request.askHidden('Cloudflare account ID (hidden): '));
  const token = parseToken(await request.askHidden('D1 token for this run (hidden): '));
  const typed = await request.ask(
    `This works on the ${environment.toUpperCase()} database. Type "${environment}" to continue: `,
  );
  if (typed !== environment) throw new RemoteError('Not confirmed; nothing was changed.');
  const db = remoteDb({
    accountId,
    databaseId,
    token,
    ...(request.fetch === undefined ? {} : { fetch: request.fetch }),
  });
  await preflight(db, migrations);
  return { db, environment };
}

/** The line for the holder's operations log: no name, login code or secret. */
export const operationsLine = (
  command: string,
  environment: Operator['environment'],
  requestId: string,
  outcome: string,
  now: Date = new Date(),
): string =>
  `Operations log: ${now.toISOString()} ${command} ${environment} ${outcome} run ${requestId}\n`;
