// Usage: node scripts/check-config.ts   (from apps/api; part of `pnpm check`)
import { unstable_readConfig } from 'wrangler';
import { configProblems, d1Check } from './lib/config-check.ts';

const ENVIRONMENTS = [undefined, 'staging', 'production'] as const;

let failed = false;
for (const env of ENVIRONMENTS) {
  const config = unstable_readConfig(
    env === undefined ? { config: 'wrangler.jsonc' } : { config: 'wrangler.jsonc', env },
    { hideWarnings: true },
  );
  const d1 = d1Check(config.d1_databases, env);
  const problems = [...configProblems(config), ...d1.problems];
  const label = env ?? 'top level';
  for (const notice of d1.notices) {
    process.stdout.write(`Worker config (${label}): note: ${notice}\n`);
  }
  if (problems.length === 0) {
    process.stdout.write(`Worker config (${label}): OK\n`);
  } else {
    failed = true;
    process.stderr.write(`Worker config (${label}):\n  ${problems.join('\n  ')}\n`);
  }
}
if (failed) process.exitCode = 1;
