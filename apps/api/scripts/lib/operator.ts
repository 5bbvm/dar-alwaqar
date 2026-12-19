// Opens the database a maintenance command asked for (D-106): the local one, or with `--remote` a
// deployed one, after the hidden account ID and token, the typed environment name and the preflight.
import { parseArgs } from 'node:util';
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

/** The command line both commands take. A stray argument could be a pasted secret: never echoed. */
export function operatorArgs(args: readonly string[]): {
  readonly persistTo: string | undefined;
  readonly remote: string | undefined;
} {
  try {
    const { values } = parseArgs({
      args: [...args],
      options: { 'persist-to': { type: 'string' }, remote: { type: 'string' } },
    });
    return { persistTo: values['persist-to'], remote: values.remote };
  } catch {
    throw new RemoteError(
      'Usage: [--persist-to <folder> | --remote <staging|production>], and nothing else.',
    );
  }
}

/**
 * Runs the part that changes the database with Ctrl+C ignored: stopping between the change and its
 * confirmation would leave the operator without a result. Under `pnpm`, a second Ctrl+C still ends it,
 * so the runbooks say not to press it.
 */
export async function uninterrupted<T>(
  work: () => Promise<T>,
  signals: Pick<NodeJS.Process, 'on' | 'off'> = process,
): Promise<T> {
  const ignore = (): void => {};
  signals.on('SIGINT', ignore);
  try {
    return await work();
  } finally {
    signals.off('SIGINT', ignore);
  }
}

export interface OperatorRequest {
  readonly local: WranglerTarget;
  /** The raw value of `--remote`, or undefined for the local database. */
  readonly remote: string | undefined;
  /** Absolute paths of wrangler.jsonc and the migrations folder. */
  readonly config: string;
  readonly migrations: string;
  /**
   * The migrations the remote database must have, when not this checkout's: the importer expects an
   * older backup's (D-110). Checked by the preflight like the default.
   */
  readonly expectedMigrations?: readonly string[];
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
  const migrations = request.expectedMigrations ?? migrationNames(request.migrations);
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
