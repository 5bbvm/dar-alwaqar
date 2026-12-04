// Checks each Wrangler environment's resolved configuration (D-058, D-060, D-033): its vars pass
// the runtime schema, and the settings that do not inherit are present in every environment.
import { ConfigError, parseVars, REQUIRED_SECRETS } from '../../src/platform/config/schema.ts';

/** D-077: the absolute ceiling for `limits.cpu_ms`. */
export const CPU_MS_MAX = 300;
/** The per-IP login limiter's binding name (D-025). */
export const LOGIN_LIMITER_BINDING = 'LOGIN_IP_LIMITER';

/** The parts of wrangler's resolved configuration this check reads. */
export interface ResolvedWorkerConfig {
  readonly vars: Readonly<Record<string, unknown>>;
  readonly send_metrics?: boolean | undefined;
  readonly limits?: { readonly cpu_ms?: number | undefined } | undefined;
  readonly secrets?: { readonly required?: readonly string[] | undefined } | undefined;
  readonly ratelimits?:
    | readonly {
        readonly name: string;
        readonly namespace_id: string;
        readonly simple: { readonly limit: number; readonly period: number };
      }[]
    | undefined;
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
    parseVars(config.vars);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    problems.push(`vars: ${error.message}`);
  }
  if (config.send_metrics !== false) problems.push('send_metrics must be false');
  const cpuMs = config.limits?.cpu_ms;
  if (cpuMs === undefined) problems.push('limits.cpu_ms must be set (D-033)');
  else if (cpuMs > CPU_MS_MAX) problems.push(`limits.cpu_ms must not exceed ${CPU_MS_MAX} (D-077)`);
  // Secrets are declared, never inferred, so the generated types stay deterministic (S14).
  const declared = config.secrets?.required ?? [];
  for (const secret of REQUIRED_SECRETS) {
    if (!declared.includes(secret)) problems.push(`secrets.required must list ${secret}`);
  }
  const limiter = config.ratelimits?.find((entry) => entry.name === LOGIN_LIMITER_BINDING);
  if (limiter === undefined)
    problems.push(`the ${LOGIN_LIMITER_BINDING} rate limit is missing (S16)`);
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
