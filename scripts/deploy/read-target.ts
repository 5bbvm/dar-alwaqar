// Token jobs: reads the targets from the checked-out wrangler.jsonc and wrangler.jobs.jsonc and refuses
// one that breaks the deploy rules; later steps re-read it themselves (T0.8a plan §3.2 step 4, D-108).
// `--check` validates both environments (part of `pnpm contract`);
// `--open` also refuses a closed target (a rollback, D-107);
// `--closed` refuses an open one (a Time Travel restore or a migration up to an older one, D-110);
// `--json` prints both environments' structure, for the parity test against wrangler's own reader.
// Usage: node scripts/deploy/read-target.ts <staging|production> [--open|--closed] | --check | --json
import { readFileSync } from 'node:fs';
import { main, UsageError } from './lib/cli.ts';
import { readJobsTarget } from './lib/jobs-target.ts';
import {
  DEPLOY_ENVIRONMENTS,
  type DeployEnvironment,
  isDeployEnvironment,
  type ReadOptions,
  readTarget,
} from './lib/target.ts';

await main(() => {
  const [argument = '', option] = process.argv.slice(2);
  const config = readFileSync('apps/api/wrangler.jsonc', 'utf8');
  const jobsConfig = readFileSync('apps/api/wrangler.jobs.jsonc', 'utf8');
  const read = (environment: DeployEnvironment, options: ReadOptions = {}) => {
    const api = readTarget(config, environment, options);
    return { ...api, jobs: readJobsTarget(jobsConfig, environment, api, options) };
  };
  if (argument === '--check') {
    for (const environment of DEPLOY_ENVIRONMENTS) read(environment, { structureOnly: true });
    process.stdout.write('Deploy targets: OK (structure)\n');
    return;
  }
  if (argument === '--json') {
    const targets = Object.fromEntries(
      DEPLOY_ENVIRONMENTS.map((environment) => [
        environment,
        read(environment, { structureOnly: true }),
      ]),
    );
    process.stdout.write(`${JSON.stringify(targets)}\n`);
    return;
  }
  if (
    !isDeployEnvironment(argument) ||
    (option !== undefined && option !== '--open' && option !== '--closed')
  ) {
    throw new UsageError(
      'usage: read-target.ts <staging|production> [--open|--closed] | --check | --json',
    );
  }
  const target = read(argument);
  if (option === '--open' && target.serviceMode !== 'open') {
    throw new Error(
      'the service is closed: a rollback could open it with an older version (D-107)',
    );
  }
  if (option === '--closed' && target.serviceMode !== 'closed') {
    throw new Error('the service is not closed in this checkout: close it first (D-107, D-110)');
  }
  process.stdout.write(
    `Target ${target.name}: reachable ${target.reachable}, blocklist enforced ${target.blocklistEnforced}, service ${target.serviceMode}\n` +
      `Target ${target.jobs.name}: backup key ${target.jobs.hasRecipient ? 'set' : 'UNSET, so no backup is made'}\n`,
  );
});
