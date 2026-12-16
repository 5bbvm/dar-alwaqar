// Token jobs: reads the target from the checked-out wrangler.jsonc and refuses one that breaks the
// deploy rules; later steps re-read it themselves (T0.8a plan §3.2 step 4). `--check` validates both environments (part of `pnpm contract`);
// `--json` prints both environments' structure, for the parity test against wrangler's own reader.
// Usage: node scripts/deploy/read-target.ts <staging|production> | --check | --json
import { readFileSync } from 'node:fs';
import { main, UsageError } from './lib/cli.ts';
import { DEPLOY_ENVIRONMENTS, isDeployEnvironment, readTarget } from './lib/target.ts';

await main(() => {
  const [argument = ''] = process.argv.slice(2);
  const config = readFileSync('apps/api/wrangler.jsonc', 'utf8');
  if (argument === '--check') {
    for (const environment of DEPLOY_ENVIRONMENTS)
      readTarget(config, environment, { structureOnly: true });
    process.stdout.write('Deploy targets: OK (structure)\n');
    return;
  }
  if (argument === '--json') {
    const targets = Object.fromEntries(
      DEPLOY_ENVIRONMENTS.map((environment) => [
        environment,
        readTarget(config, environment, { structureOnly: true }),
      ]),
    );
    process.stdout.write(`${JSON.stringify(targets)}\n`);
    return;
  }
  if (!isDeployEnvironment(argument)) {
    throw new UsageError('usage: read-target.ts <staging|production> | --check | --json');
  }
  const target = readTarget(config, argument);
  process.stdout.write(
    `Target ${target.name}: reachable ${target.reachable}, blocklist enforced ${target.blocklistEnforced}\n`,
  );
});
