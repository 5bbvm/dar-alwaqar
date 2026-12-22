// Token jobs, before migrating or deploying and again straight after a deploy: a reachable target must
// answer through Cloudflare Access (T0.8a plan §3.6, D-106). It never prints the redirect location, which names the Access team.
// Usage: node scripts/deploy/access-check.ts <staging|production>
import { readFileSync } from 'node:fs';
import { requireAccess } from './lib/access.ts';
import { main, UsageError } from './lib/cli.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

await main(async () => {
  const [environment = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment)) {
    throw new UsageError('usage: access-check.ts <staging|production>');
  }
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), environment);
  if (!target.reachable) {
    process.stdout.write('Access check: skipped, the target is unreachable\n');
    return;
  }
  try {
    await requireAccess(target.appOrigin);
  } catch (error) {
    throw new Error(`Access check: ${(error as Error).message}`);
  }
  process.stdout.write('Access check: Cloudflare Access answered\n');
});
