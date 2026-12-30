// Checks each Wrangler environment's resolved configuration (D-058, D-060, D-033): its vars pass
// the runtime schema, the settings that do not inherit are present in every environment, and the
// environments sharing one account never collide (D-092, D-093).

import { parseJobsConfig } from '../../src/platform/config/jobs-schema.ts';
import { ConfigError, parseVars, REQUIRED_SECRETS } from '../../src/platform/config/schema.ts';
import { JOBS_WORKER_SCHEDULES, SCHEDULES } from '../../src/platform/jobs/schedules.ts';

/** D-077: the absolute ceiling for `limits.cpu_ms`. */
export const CPU_MS_MAX = 300;
/** The jobs Worker's own ceiling (D-130): it answers no request, so D-077's reason does not reach it. */
export const JOBS_CPU_MS_MAX = 10_000;
/** The per-IP login limiter's binding name (D-025). */
export const LOGIN_LIMITER_BINDING = 'LOGIN_IP_LIMITER';
/** The per-IP limiter of the web app's reports (D-109). */
export const REPORT_LIMITER_BINDING = 'REPORT_IP_LIMITER';
/** Reports per address and kind (D-109): a page sends at most six, so 30 a minute leaves room for a classroom. */
const REPORT_LIMIT = { limit: 30, period: 60 } as const;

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
  readonly triggers?: { readonly crons?: readonly string[] | undefined } | undefined;
  readonly analytics_engine_datasets?:
    | readonly { readonly binding: string; readonly dataset?: string | undefined }[]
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
  const reports = config.ratelimits?.find((entry) => entry.name === REPORT_LIMITER_BINDING);
  if (reports === undefined) {
    problems.push(`the ${REPORT_LIMITER_BINDING} rate limit is missing (D-109)`);
  } else if (
    reports.simple.limit !== REPORT_LIMIT.limit ||
    reports.simple.period !== REPORT_LIMIT.period
  ) {
    problems.push(`the ${REPORT_LIMITER_BINDING} rate limit must be 30 a minute (D-109)`);
  }
  // One error dataset per environment, named after it, so two environments never share counts.
  const datasets = config.analytics_engine_datasets ?? [];
  const expected = `dar_alwaqar_${String(config.vars['ENVIRONMENT'])}_errors`;
  if (
    datasets.length !== 1 ||
    datasets[0]?.binding !== 'ERRORS' ||
    datasets[0].dataset !== expected
  ) {
    problems.push(
      "analytics_engine_datasets must be exactly ERRORS on the environment's own dataset (D-109)",
    );
  }
  const crons = [...(config.triggers?.crons ?? [])].sort();
  if (crons.join('|') !== [...SCHEDULES].sort().join('|')) {
    problems.push('triggers.crons must be exactly the schedules of the jobs (D-107)');
  }
  if (config.observability?.enabled !== true) problems.push('observability.enabled must be true');
  if (config.observability?.logs?.invocation_logs !== false) {
    problems.push('observability.logs.invocation_logs must be false (D-060)');
  }
  return problems;
}

/** How the Worker serves the web app (T0.7, D-100): its built files, the API before them. */
export const EXPECTED_ASSETS = {
  directory: '../web/dist',
  not_found_handling: 'single-page-application',
  run_worker_first: ['/api/*'],
} as const;

/** The parts of the resolved `assets` setting this check reads. */
export interface AssetsConfig {
  readonly directory?: string | undefined;
  readonly binding?: string | undefined;
  readonly not_found_handling?: string | undefined;
  readonly html_handling?: string | undefined;
  readonly run_worker_first?: boolean | readonly string[] | undefined;
}

/**
 * Every environment serves the same app the same way: the web build, unknown paths answered with
 * the app (its router decides), and only `/api/*` reaching the Worker first, so the API keeps its
 * own headers and the app's files bypass the Worker. No binding: the Worker never reads the files.
 */
export function assetsProblems(assets: AssetsConfig | undefined): string[] {
  if (assets === undefined) return ['assets must serve the web app (D-100)'];
  const problems: string[] = [];
  if (assets.directory !== EXPECTED_ASSETS.directory) {
    problems.push(`assets.directory must be "${EXPECTED_ASSETS.directory}"`);
  }
  if (assets.not_found_handling !== EXPECTED_ASSETS.not_found_handling) {
    problems.push(`assets.not_found_handling must be "${EXPECTED_ASSETS.not_found_handling}"`);
  }
  const first = assets.run_worker_first;
  if (!Array.isArray(first) || first.length !== 1 || first[0] !== '/api/*') {
    problems.push('assets.run_worker_first must be exactly ["/api/*"]');
  }
  if (assets.binding !== undefined) problems.push('assets must not have a binding');
  if (assets.html_handling !== undefined) problems.push('assets.html_handling must stay default');
  return problems;
}

/** The D1 entry for local development and tests: never a real database (D-072). */
export const LOCAL_D1_ID = '00000000-0000-0000-0000-000000000000';

export interface D1Entry {
  readonly binding: string;
  readonly database_name?: string | undefined;
  readonly database_id?: string | undefined;
  readonly migrations_dir?: string | undefined;
  readonly jurisdiction?: string | undefined;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The `DB` binding rules for one environment (`undefined` is the top level). */
export function d1Check(
  entries: readonly D1Entry[] | undefined,
  env: string | undefined,
): string[] {
  const db = (entries ?? []).find((entry) => entry.binding === 'DB');
  if (db === undefined) return ['the DB binding is missing (D-072)'];
  const problems: string[] = [];
  if (db.migrations_dir !== 'migrations') problems.push('DB.migrations_dir must be "migrations"');
  if (env === undefined) {
    if (db.database_id !== LOCAL_D1_ID) {
      problems.push('the top-level DB binding is local-only and must use the all-zero ID');
    }
    return problems;
  }
  const id = db.database_id ?? '';
  if (!UUID.test(id) || id === LOCAL_D1_ID) {
    problems.push(`DB in ${env} needs its real database ID`);
  }
  // Only used if wrangler ever provisions the database itself; kept as a fail-safe (D-068, D-093).
  if (db.jurisdiction !== 'eu') problems.push(`DB.jurisdiction in ${env} must be "eu" (D-068)`);
  return problems;
}

export interface R2Entry {
  readonly binding: string;
  readonly bucket_name?: string | undefined;
  readonly jurisdiction?: string | undefined;
}

/** The API's buckets: the erasure ledger (D-107) and the backups it serves (D-108). */
export const API_BUCKETS = ['ERASURE_LEDGER', 'BACKUPS'] as const;

/** Exactly these buckets: present everywhere, and in the EU wherever they are real. */
export function r2Check(
  entries: readonly R2Entry[] | undefined,
  env: string | undefined,
  expected: readonly string[] = API_BUCKETS,
): string[] {
  const problems: string[] = [];
  for (const binding of expected) {
    const entry = entries?.find((candidate) => candidate.binding === binding);
    if (!entry?.bucket_name) problems.push(`the ${binding} bucket is missing (D-107, D-108)`);
    else if (env !== undefined && entry.jurisdiction !== 'eu') {
      problems.push(`${binding}.jurisdiction in ${env} must be "eu" (D-068)`);
    }
  }
  for (const { binding } of entries ?? []) {
    if (!expected.includes(binding)) problems.push(`the bucket ${binding} is not expected`);
  }
  return problems;
}

/** The parts of a resolved environment the cross-environment rules read. */
export interface DeployedEnvironment extends ResolvedWorkerConfig {
  readonly name?: string | undefined;
  readonly workers_dev?: boolean | undefined;
  readonly preview_urls?: boolean | undefined;
  readonly d1_databases?: readonly D1Entry[] | undefined;
  readonly r2_buckets?: readonly R2Entry[] | undefined;
}

/** The parts of the jobs Worker's resolved configuration its check reads (D-108). */
export interface JobsWorkerConfig extends DeployedEnvironment {
  readonly compatibility_date?: string | undefined;
  readonly routes?: readonly unknown[] | undefined;
  readonly assets?: unknown;
}

/**
 * The jobs Worker against the API's configuration of the same environment: the same mode, database and
 * backups bucket, its own name and schedule, nothing that reaches it, and no other binding or secret.
 */
export function jobsWorkerProblems(
  jobs: JobsWorkerConfig,
  api: JobsWorkerConfig,
  env: string | undefined,
): string[] {
  const problems: string[] = [];
  try {
    parseJobsConfig(jobs.vars);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    problems.push(`vars: ${error.message}`);
  }
  for (const key of ['ENVIRONMENT', 'SERVICE_MODE']) {
    if (jobs.vars[key] !== api.vars[key]) problems.push(`vars.${key} must be the API's (D-108)`);
  }
  if (jobs.compatibility_date !== api.compatibility_date) {
    problems.push("compatibility_date must be the API's");
  }
  if (jobs.workers_dev !== false) problems.push('workers_dev must be false');
  if (jobs.preview_urls !== false) problems.push('preview_urls must be false');
  if ((jobs.routes ?? []).length > 0) problems.push('routes must be empty');
  if (jobs.assets !== undefined) problems.push('assets are not allowed');
  if ((jobs.secrets?.required ?? []).length > 0) problems.push('it must hold no secret');
  if ((jobs.ratelimits ?? []).length > 0) problems.push('it must hold no rate limit');
  if (jobs.send_metrics !== false) problems.push('send_metrics must be false');
  const cpuMs = jobs.limits?.cpu_ms;
  if (cpuMs === undefined || cpuMs > JOBS_CPU_MS_MAX) {
    problems.push(`limits.cpu_ms must be set, up to ${JOBS_CPU_MS_MAX} (D-130)`);
  }
  if ((jobs.triggers?.crons ?? []).join('|') !== JOBS_WORKER_SCHEDULES.join('|')) {
    problems.push('triggers.crons must be exactly the nightly export (D-108)');
  }
  if (jobs.observability?.enabled !== true) problems.push('observability.enabled must be true');
  if (jobs.observability?.logs?.invocation_logs !== false) {
    problems.push('observability.logs.invocation_logs must be false (D-060)');
  }
  problems.push(...d1Check(jobs.d1_databases, env), ...r2Check(jobs.r2_buckets, env, ['BACKUPS']));
  if ((jobs.d1_databases ?? []).length !== 1) problems.push('DB must be its only database');
  const id = (config: JobsWorkerConfig) =>
    config.d1_databases?.find((entry) => entry.binding === 'DB')?.database_id;
  const bucket = (config: JobsWorkerConfig) =>
    config.r2_buckets?.find((entry) => entry.binding === 'BACKUPS')?.bucket_name;
  if (id(jobs) !== id(api)) problems.push("DB must be the API's database");
  if (bucket(jobs) !== bucket(api)) problems.push("BACKUPS must be the API's bucket");
  return problems;
}

/** The resolved keys the jobs Worker may set; every other key must be empty (D-108: DB and BACKUPS only). */
const JOBS_WORKER_KEYS: ReadonlySet<string> = new Set([
  // Wrangler's own bookkeeping and build settings.
  'configPath',
  'userConfigPath',
  'topLevelName',
  'definedEnvironments',
  'targetEnvironment',
  'jsx_factory',
  'jsx_fragment',
  'python_modules',
  'dev',
  'build',
  'minify',
  // Checked in jobsWorkerProblems or below.
  'name',
  'main',
  'compatibility_date',
  'send_metrics',
  'workers_dev',
  'preview_urls',
  'routes',
  'limits',
  'triggers',
  'observability',
  'vars',
  'd1_databases',
  'r2_buckets',
]);
const JOBS_WORKER_VARS = ['BACKUP_RECIPIENT', 'ENVIRONMENT', 'SERVICE_MODE'];

/** Absent, false, or made only of empty lists and objects: Wrangler fills some keys this way. */
function isEmptySetting(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === '') return true;
  if (Array.isArray(value)) return value.length === 0;
  if (typeof value === 'object') return Object.values(value).every(isEmptySetting);
  return false;
}

/**
 * Everything else the jobs Worker's resolved configuration holds: no other binding of any kind, no
 * tail consumer, Logpush, trace, compatibility flag, build command or extra variable, and its own
 * entry point. Names keys only, never values.
 */
export function jobsWorkerSurfaceProblems(resolved: Readonly<Record<string, unknown>>): string[] {
  const problems: string[] = [];
  for (const [key, value] of Object.entries(resolved)) {
    if (!JOBS_WORKER_KEYS.has(key) && !isEmptySetting(value)) {
      problems.push(`${key} is not allowed: it is bound to DB and BACKUPS only (D-108)`);
    }
  }
  const vars = Object.keys((resolved['vars'] as Record<string, unknown> | undefined) ?? {}).sort();
  if (vars.join('|') !== JOBS_WORKER_VARS.join('|')) {
    problems.push(`vars must be exactly ${JOBS_WORKER_VARS.join(', ')}`);
  }
  const main = String(resolved['main'] ?? '').replaceAll('\\', '/');
  if (!main.endsWith('/src/jobs.ts')) problems.push('main must be src/jobs.ts');
  const build = (resolved['build'] as Record<string, unknown> | undefined) ?? {};
  if (Object.entries(build).some(([key, value]) => key !== 'watch_dir' && !isEmptySetting(value))) {
    problems.push('build may set only watch_dir: no build command');
  }
  // Logs stay in Workers Logs: no trace, no export destination, nothing this list does not know.
  const observability = (resolved['observability'] as Record<string, unknown> | undefined) ?? {};
  const logs = (observability['logs'] as Record<string, unknown> | undefined) ?? {};
  const extra = [
    ...Object.entries(observability)
      .filter(
        ([key, value]) =>
          !['enabled', 'head_sampling_rate', 'logs'].includes(key) && !isEmptySetting(value),
      )
      .map(([key]) => key),
    ...Object.entries(logs)
      .filter(
        ([key, value]) =>
          !['enabled', 'invocation_logs', 'head_sampling_rate'].includes(key) &&
          !isEmptySetting(value),
      )
      .map(([key]) => `logs.${key}`),
  ];
  for (const key of extra) problems.push(`observability.${key} is not allowed`);
  return problems;
}

/** Production is served only from its custom domain (D-092). Absent keys fail: no default is assumed. */
export function productionExposureProblems(production: DeployedEnvironment): string[] {
  const problems: string[] = [];
  if (production.workers_dev !== false)
    problems.push('production must set workers_dev: false (D-092)');
  if (production.preview_urls !== false) {
    problems.push('production must set preview_urls: false (D-092)');
  }
  return problems;
}

/** Staging serves workers.dev behind Access, without preview URLs (D-042 as amended by D-093). */
export function stagingExposureProblems(staging: DeployedEnvironment): string[] {
  return staging.preview_urls === false ? [] : ['staging must set preview_urls: false (D-093)'];
}

/**
 * Staging, production and the top level share one account (D-092), so nothing may collide: Worker
 * names, database names and IDs, and rate-limit namespaces (account-wide). Fails closed when a binding
 * is missing, and names only the rule, never a value.
 */
export function crossEnvironmentProblems(
  environments: Readonly<Record<'top level' | 'staging' | 'production', DeployedEnvironment>>,
): string[] {
  const problems: string[] = [];
  const entries = Object.entries(environments);
  const distinct = (rule: string, pick: (config: DeployedEnvironment) => readonly string[]) => {
    const seen = new Map<string, string>();
    for (const [label, config] of entries) {
      const values = pick(config);
      if (values.length === 0) problems.push(`${rule}: missing in ${label}`);
      for (const value of values) {
        const key = value.toLowerCase();
        const other = seen.get(key);
        if (other === label) problems.push(`${rule}: ${label} repeats a value`);
        else if (other !== undefined) problems.push(`${rule}: ${other} and ${label} share a value`);
        seen.set(key, label);
      }
    }
  };
  const db = (config: DeployedEnvironment) =>
    config.d1_databases?.find((entry) => entry.binding === 'DB');
  distinct('Worker names must differ', (config) => (config.name ? [config.name] : []));
  distinct('DB.database_name must differ', (config) => {
    const name = db(config)?.database_name;
    return name ? [name] : [];
  });
  distinct('DB.database_id must differ', (config) => {
    const id = db(config)?.database_id;
    return id ? [id] : [];
  });
  // A shared ledger would replay one environment's erasures on the other (D-107).
  distinct('R2 bucket names must differ', (config) =>
    (config.r2_buckets ?? []).flatMap((entry) => entry.bucket_name ?? []),
  );
  distinct('rate-limit namespace_id must differ (account-wide, D-092)', (config) =>
    (config.ratelimits ?? []).map((entry) => entry.namespace_id),
  );
  return problems;
}
