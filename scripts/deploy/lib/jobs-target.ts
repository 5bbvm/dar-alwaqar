// What a token job may know about the jobs Worker (T0.8c, D-108), read from the checked-out
// wrangler.jobs.jsonc like the API's target. Nothing may reach this Worker, it holds no secret, and it is
// closed and opened together with the API.
import { asObject, type JsonValue, parseJsonc } from './jsonc.ts';
import { type DeployEnvironment, type ReadOptions, type Target, TargetError } from './target.ts';

export const JOBS_TOP_LEVEL_NAME = 'dar-alwaqar-jobs';
/** An age public key, post-quantum hybrid (the tool's default) or classic. */
const RECIPIENT = /^age1(?:pq1[02-9ac-hj-np-z]{1952}|[02-9ac-hj-np-z]{58})$/;

/** The only keys the file may set, at the top and in each environment (D-108: DB and BACKUPS only). */
const ENV_KEYS = new Set([
  'name',
  'workers_dev',
  'preview_urls',
  'routes',
  'limits',
  'observability',
  'vars',
  'd1_databases',
  'r2_buckets',
  'triggers',
]);
const TOP_KEYS = new Set([
  ...ENV_KEYS,
  '$schema',
  'main',
  'compatibility_date',
  'send_metrics',
  'minify',
  'env',
]);
const VARS = ['BACKUP_RECIPIENT', 'ENVIRONMENT', 'SERVICE_MODE'];

export interface JobsTarget {
  readonly name: string;
  readonly serviceMode: string;
  /** Whether the environment has a backup key. Without one the nightly job fails, on purpose. */
  readonly hasRecipient: boolean;
}

export function readJobsTarget(
  configText: string,
  environment: DeployEnvironment,
  api: Pick<Target, 'serviceMode'>,
  options: ReadOptions = {},
): JobsTarget {
  let config: JsonValue;
  try {
    config = parseJsonc(configText);
  } catch (error) {
    throw new TargetError(`wrangler.jobs.jsonc does not parse: ${(error as Error).message}`);
  }
  const top = asObject(config) ?? {};
  const env = asObject(asObject(top['env'])?.[environment]);
  if (env === undefined) throw new TargetError(`jobs env.${environment} is missing`);
  const problems: string[] = [];

  const name = `${JOBS_TOP_LEVEL_NAME}-${environment}`;
  if (env['name'] !== name) problems.push(`name must be ${name}`);
  // Declared literally, as for the API: an absent key is a refusal, not a default.
  if (env['workers_dev'] !== false) problems.push('workers_dev must be false');
  if (env['preview_urls'] !== false) problems.push('preview_urls must be false');
  const routes = env['routes'];
  if (!Array.isArray(routes) || routes.length > 0) problems.push('routes must be empty');
  for (const key of ['route', 'custom_domain', 'custom_domains', 'assets', 'secrets']) {
    if (key in env || key in top) problems.push(`${key} is not allowed`);
  }

  const extra = [
    ...Object.keys(top).filter((key) => !TOP_KEYS.has(key)),
    ...Object.keys(env).filter((key) => !ENV_KEYS.has(key)),
  ];
  if (extra.length > 0) problems.push(`not allowed: ${[...new Set(extra)].sort().join(', ')}`);
  if (top['main'] !== 'src/jobs.ts') problems.push('main must be src/jobs.ts');

  const vars = asObject(env['vars']);
  if (
    Object.keys(vars ?? {})
      .sort()
      .join('|') !== VARS.join('|')
  ) {
    problems.push(`vars must be exactly ${VARS.join(', ')}`);
  }
  if (vars?.['SERVICE_MODE'] !== api.serviceMode) {
    problems.push("vars.SERVICE_MODE must be the API's: both Workers close and open together");
  }
  const recipient = vars?.['BACKUP_RECIPIENT'];
  const hasRecipient = typeof recipient === 'string' && RECIPIENT.test(recipient);
  if (!hasRecipient && recipient !== 'unset') {
    problems.push('vars.BACKUP_RECIPIENT must be an age public key, or unset');
  } else if (!hasRecipient && environment === 'production' && !options.structureOnly) {
    problems.push('vars.BACKUP_RECIPIENT is unset: production needs its backup key');
  }

  if (problems.length > 0) {
    throw new TargetError(`jobs env.${environment}: ${problems.join('; ')}`);
  }
  return { name, serviceMode: api.serviceMode, hasRecipient };
}
