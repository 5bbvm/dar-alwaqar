// Token jobs, before migrating or deploying: a reachable target must answer through Cloudflare Access
// (T0.8a plan §3.6). It never prints the redirect location, which names the Access team.
// Usage: node scripts/deploy/access-check.ts <staging|production>
import { readFileSync } from 'node:fs';
import { main, UsageError } from './lib/cli.ts';
import { accessVerdict } from './lib/remote.ts';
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
  let status = 0;
  let location: string | null = null;
  try {
    const response = await fetch(`${target.appOrigin}/`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    status = response.status;
    location = response.headers.get('location');
  } catch {
    throw new Error('Access check: the request failed');
  }
  if (accessVerdict(status, location) !== 'access') {
    throw new Error(`Access check: the target answered ${status} without Cloudflare Access`);
  }
  process.stdout.write('Access check: Cloudflare Access answered\n');
});
