// What a token job may know about its target, read from the checked-out wrangler.jsonc and never from
// the build artifact (T0.8a plan §3.2 step 4). Every key it needs is declared literally in each
// deployed environment, so no inheritance logic is needed: a missing key is a refusal.
import { asObject, type JsonValue, parseJsonc } from './jsonc.ts';

export const DEPLOY_ENVIRONMENTS = ['staging', 'production'] as const;
export type DeployEnvironment = (typeof DEPLOY_ENVIRONMENTS)[number];

/** The top-level Worker name: local only, never deployed (D-093). */
export const TOP_LEVEL_NAME = 'dar-alwaqar-api';
/** The Worker's required secrets, as `secrets.required` must list them (D-058, D-098). */
export const REQUIRED_SECRET_NAMES = [
  'AUTH_THROTTLE_KEY',
  'MFA_TOTP_KEYS',
  'MFA_RECOVERY_KEYS',
  'NOTES_KEYS',
  'VAPID_PRIVATE_KEY',
];

export interface Target {
  readonly environment: DeployEnvironment;
  readonly name: string;
  readonly workersDev: boolean;
  readonly previewUrls: boolean;
  readonly routeCount: number;
  readonly appOrigin: string;
  readonly serviceMode: ServiceMode;
  readonly requiredSecrets: readonly string[];
  /** Whether anything can reach the Worker: workers.dev, preview URLs or any route. */
  readonly reachable: boolean;
  /** The breached-password list must be loaded: always in production, and whenever reachable. */
  readonly blocklistEnforced: boolean;
}

/** The modes the Worker accepts (D-107); the parity test compares the value with wrangler's. */
export type ServiceMode = 'open' | 'closed';
const isServiceMode = (value: unknown): value is ServiceMode =>
  value === 'open' || value === 'closed';

export class TargetError extends Error {
  override readonly name = 'TargetError';
}

export const isDeployEnvironment = (value: string): value is DeployEnvironment =>
  (DEPLOY_ENVIRONMENTS as readonly string[]).includes(value);

/** Whether the host is this Worker's own workers.dev address: its name, one label, workers.dev. */
function isWorkersDevHost(host: string, name: JsonValue | undefined): boolean {
  const [worker, subdomain, ...rest] = host.split('.');
  return (
    worker === name &&
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain ?? '') &&
    rest.join('.') === 'workers.dev'
  );
}

/** Keys that would add a way to reach the Worker outside `routes` and `workers_dev`. */
const FORBIDDEN_KEYS = ['route', 'custom_domain', 'custom_domains'];

export interface ReadOptions {
  /**
   * `pnpm contract` checks the structure only: a placeholder origin is a deploy-time refusal, and
   * production keeps its placeholder until T0.8f gives it a domain.
   */
  readonly structureOnly?: boolean;
}

export function readTarget(
  configText: string,
  environment: DeployEnvironment,
  options: ReadOptions = {},
): Target {
  let config: JsonValue;
  try {
    config = parseJsonc(configText);
  } catch (error) {
    throw new TargetError(`wrangler.jsonc does not parse: ${(error as Error).message}`);
  }
  const env = asObject(asObject(asObject(config)?.['env'])?.[environment]);
  if (env === undefined) throw new TargetError(`env.${environment} is missing`);
  const problems: string[] = [];

  const flag = (key: string): boolean => {
    const value = env[key];
    if (typeof value !== 'boolean') problems.push(`${key} must be declared as true or false`);
    return value === true;
  };

  const name = env['name'];
  if (typeof name !== 'string') problems.push('name must be declared');
  else if (name === TOP_LEVEL_NAME) problems.push('name must not be the top-level name');
  else if (name !== `${TOP_LEVEL_NAME}-${environment}`) {
    problems.push(`name must be ${TOP_LEVEL_NAME}-${environment}`);
  }

  const workersDev = flag('workers_dev');
  const previewUrls = flag('preview_urls');
  const routes = env['routes'];
  if (!Array.isArray(routes)) problems.push('routes must be declared as a list');
  const routeCount = Array.isArray(routes) ? routes.length : 0;
  for (const key of FORBIDDEN_KEYS) {
    if (key in env) problems.push(`${key} is not allowed; use routes`);
  }

  const appOrigin = asObject(env['vars'])?.['APP_ORIGIN'];
  if (typeof appOrigin !== 'string') problems.push('vars.APP_ORIGIN must be declared');

  const serviceMode = asObject(env['vars'])?.['SERVICE_MODE'];
  if (!isServiceMode(serviceMode)) problems.push('vars.SERVICE_MODE must be open or closed');

  const required = asObject(env['secrets'])?.['required'];
  const requiredSecrets = Array.isArray(required)
    ? required.filter((item): item is string => typeof item === 'string')
    : [];
  if (
    !Array.isArray(required) ||
    requiredSecrets.length !== required.length ||
    [...requiredSecrets].sort().join() !== [...REQUIRED_SECRET_NAMES].sort().join()
  ) {
    problems.push(`secrets.required must be exactly ${REQUIRED_SECRET_NAMES.join(', ')}`);
  }

  if (environment === 'production' && workersDev)
    problems.push('production workers_dev must be false');
  if (previewUrls) problems.push('preview_urls must be false');
  // Staging is workers.dev only (D-092): the Access check asks no other address.
  if (environment === 'staging' && routeCount > 0) problems.push('staging routes must be empty');
  // Wrangler would inherit it into every environment.
  if ('route' in (asObject(config) ?? {})) problems.push('a top-level route is not allowed');

  const reachable = workersDev || previewUrls || routeCount > 0;
  if (typeof appOrigin === 'string') {
    let host = '';
    let hostAndPort = '';
    try {
      const url = new URL(appOrigin);
      host = url.hostname;
      hostAndPort = url.host;
      if (url.protocol !== 'https:' || url.origin !== appOrigin) {
        problems.push('vars.APP_ORIGIN must be an https origin');
      }
    } catch {
      problems.push('vars.APP_ORIGIN must be an https origin');
    }
    // The placeholder is allowed only for a staging nothing can reach (D-105).
    const placeholder = host === 'invalid' || host.endsWith('.invalid');
    if (placeholder && !options.structureOnly && (environment === 'production' || reachable)) {
      problems.push('vars.APP_ORIGIN is still a placeholder (.invalid)');
    } else if (workersDev && !isWorkersDevHost(hostAndPort, name)) {
      // The Access check asks APP_ORIGIN, so it must be the address workers_dev opens, exactly.
      problems.push('vars.APP_ORIGIN must be https://<name>.<subdomain>.workers.dev');
    }
  }

  if (problems.length > 0) {
    throw new TargetError(`env.${environment}: ${problems.join('; ')}`);
  }
  return {
    environment,
    name: name as string,
    workersDev,
    previewUrls,
    routeCount,
    appOrigin: appOrigin as string,
    serviceMode: serviceMode as ServiceMode,
    requiredSecrets,
    reachable,
    blocklistEnforced: environment === 'production' || reachable,
  };
}
