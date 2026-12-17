// Usage: node scripts/check-config.ts   (from apps/api; part of `pnpm check`)
import { unstable_readConfig } from 'wrangler';
import {
  assetsProblems,
  configProblems,
  crossEnvironmentProblems,
  type DeployedEnvironment,
  d1Check,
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
for (const env of ENVIRONMENTS) {
  const config = unstable_readConfig(
    env === undefined ? { config: 'wrangler.jsonc' } : { config: 'wrangler.jsonc', env },
    { hideWarnings: true },
  );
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
