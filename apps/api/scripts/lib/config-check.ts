// Checks each Wrangler environment's resolved configuration (D-058, D-060, D-033): its vars pass
// the runtime schema, and the settings that do not inherit are present in every environment.
import { ConfigError, parseConfig } from '../../src/platform/config/schema.ts';

/** The parts of wrangler's resolved configuration this check reads. */
export interface ResolvedWorkerConfig {
  readonly vars: Readonly<Record<string, unknown>>;
  readonly send_metrics?: boolean | undefined;
  readonly limits?: { readonly cpu_ms?: number | undefined } | undefined;
  readonly observability?:
    | {
        readonly enabled?: boolean | undefined;
        readonly logs?: { readonly invocation_logs?: boolean | undefined } | undefined;
      }
    | undefined;
}

export function configProblems(config: ResolvedWorkerConfig): string[] {
  const problems: string[] = [];
  try {
    parseConfig(config.vars);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    problems.push(`vars: ${error.message}`);
  }
  if (config.send_metrics !== false) problems.push('send_metrics must be false');
  if (config.limits?.cpu_ms === undefined) problems.push('limits.cpu_ms must be set (D-033)');
  if (config.observability?.enabled !== true) problems.push('observability.enabled must be true');
  if (config.observability?.logs?.invocation_logs !== false) {
    problems.push('observability.logs.invocation_logs must be false (D-060)');
  }
  return problems;
}

/** The D1 entry for local development and tests: never a real database (D-072). */
export const LOCAL_D1_ID = '00000000-0000-0000-0000-000000000000';

export interface D1Entry {
  readonly binding: string;
  readonly database_id?: string | undefined;
  readonly migrations_dir?: string | undefined;
}

/**
 * Environments whose real D1 binding is parked until the maintainer creates the databases (D-071,
 * D-079). T0.8 empties this list, after which a missing binding fails the check.
 */
export const PARKED_D1_ENVIRONMENTS: readonly string[] = ['staging', 'production'];

export interface D1Check {
  readonly problems: string[];
  readonly notices: string[];
}

/** The `DB` binding rules for one environment (`undefined` is the top level). */
export function d1Check(entries: readonly D1Entry[] | undefined, env: string | undefined): D1Check {
  const db = (entries ?? []).find((entry) => entry.binding === 'DB');
  if (db === undefined) {
    if (env !== undefined && PARKED_D1_ENVIRONMENTS.includes(env)) {
      return { problems: [], notices: ['the DB binding is parked until the database IDs exist'] };
    }
    return { problems: ['the DB binding is missing (D-072)'], notices: [] };
  }
  const problems: string[] = [];
  if (db.migrations_dir !== 'migrations') problems.push('DB.migrations_dir must be "migrations"');
  if (env === undefined && db.database_id !== LOCAL_D1_ID) {
    problems.push('the top-level DB binding is local-only and must use the all-zero ID');
  }
  if (env !== undefined && (db.database_id === undefined || db.database_id === LOCAL_D1_ID)) {
    problems.push(`DB in ${env} needs its real database ID`);
  }
  return { problems, notices: [] };
}
