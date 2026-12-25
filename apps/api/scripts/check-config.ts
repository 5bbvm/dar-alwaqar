// Usage: node scripts/check-config.ts   (from apps/api; part of `pnpm check`)
import { unstable_readConfig } from 'wrangler';
import {
  assetsProblems,
  configProblems,
  crossEnvironmentProblems,
  type DeployedEnvironment,
  d1Check,
  jobsWorkerProblems,
  jobsWorkerSurfaceProblems,
  productionExposureProblems,
  r2Check,
  stagingExposureProblems,
} from './lib/config-check.ts';

const ENVIRONMENTS = [undefined, 'staging', 'production'] as const;

let failed = false;
const report = (label: string, problems: readonly string[]): void => {
  if (problems.length === 0) {
    process.stdout.write(`Worker config (${label}): OK\n`);
  } else {
    failed = true;
    process.stderr.write(`Worker config (${label}):\n  ${problems.join('\n  ')}\n`);
  }
};

const resolved = new Map<string, DeployedEnvironment>();
const read = (path: string, env: (typeof ENVIRONMENTS)[number]) =>
  unstable_readConfig(env === undefined ? { config: path } : { config: path, env }, {
    hideWarnings: true,
  });
const jobsNames = new Set<string>();
for (const env of ENVIRONMENTS) {
  const config = read('wrangler.jsonc', env);
  const label = env ?? 'top level';
  resolved.set(label, config);
  report(label, [
    ...configProblems(config),
    ...assetsProblems(config.assets),
    ...d1Check(config.d1_databases, env),
    ...r2Check(config.r2_buckets, env),
    ...(env === 'production' ? productionExposureProblems(config) : []),
    ...(env === 'staging' ? stagingExposureProblems(config) : []),
  ]);
  const jobs = read('wrangler.jobs.jsonc', env);
  const name = jobs.name ?? '';
  report(`jobs, ${label}`, [
    ...jobsWorkerProblems(jobs, config, env),
    ...jobsWorkerSurfaceProblems(jobs as unknown as Record<string, unknown>),
    ...(name === '' || name === config.name || jobsNames.has(name)
      ? ['name must be its own in every environment (D-093)']
      : []),
  ]);
  jobsNames.add(name);
}
const pick = (label: string): DeployedEnvironment => {
  const config = resolved.get(label);
  if (config === undefined) throw new Error(`missing ${label}`);
  return config;
};
report(
  'across environments',
  crossEnvironmentProblems({
    'top level': pick('top level'),
    staging: pick('staging'),
    production: pick('production'),
  }),
);
if (failed) process.exitCode = 1;
