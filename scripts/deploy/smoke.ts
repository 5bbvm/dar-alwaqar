// After a deploy or a rollback: health, the service mode, security headers, and index.html byte-identical to the build
// (T0.8a plan §3.3 step 5). Holds no secret.
// Usage: node scripts/deploy/smoke.ts <staging|production> <artifact dir | --no-hash>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_FILE, parseManifest } from './lib/artifact.ts';
import { main, UsageError } from './lib/cli.ts';
import { type Observed, pageHeaders, releaseProblems, sleep } from './lib/smoke.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

async function get(url: string): Promise<{ observed: Observed; body: Uint8Array }> {
  const response = await fetch(url, {
    headers: { 'user-agent': 'dar-alwaqar-deploy-check' },
    redirect: 'manual',
    signal: AbortSignal.timeout(15_000),
  });
  const headers: Record<string, string> = {};
  response.headers.forEach((value, name) => {
    headers[name] = value;
  });
  return {
    observed: { status: response.status, headers },
    body: new Uint8Array(await response.arrayBuffer()),
  };
}

await main(async () => {
  const [environment = '', artifact = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment) || artifact === '') {
    throw new UsageError('usage: smoke.ts <staging|production> <artifact dir | --no-hash>');
  }
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), environment);
  const indexSha256 =
    artifact === '--no-hash'
      ? null
      : parseManifest(readFileSync(join(artifact, MANIFEST_FILE), 'utf8')).indexSha256;
  const { problems, waited } = await releaseProblems({
    get: (path) => get(`${target.appOrigin}${path}`),
    pause: sleep,
    serviceMode: target.serviceMode,
    headers: pageHeaders(readFileSync('apps/web/public/_headers', 'utf8')),
    indexSha256,
  });
  if (waited > 0) process.stdout.write(`The page was wrong at first: ${waited} more tries\n`);
  if (problems.length > 0) throw new Error(`smoke check failed: ${problems.join('; ')}`);
  process.stdout.write('Smoke check: OK\n');
});
