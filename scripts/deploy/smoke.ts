// After a deploy or a rollback: health, the service mode, security headers, and index.html byte-identical to the build
// (T0.8a plan §3.3 step 5). Holds no secret.
// Usage: node scripts/deploy/smoke.ts <staging|production> <artifact dir | --no-hash>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_FILE, parseManifest, sha256 } from './lib/artifact.ts';
import { main, UsageError } from './lib/cli.ts';
import {
  apiProblems,
  modeProblems,
  type Observed,
  PROTECTED_PATH,
  pageHeaders,
  pageProblems,
} from './lib/smoke.ts';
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
  const expectedSha =
    artifact === '--no-hash'
      ? null
      : parseManifest(readFileSync(join(artifact, MANIFEST_FILE), 'utf8')).indexSha256;
  const health = await get(`${target.appOrigin}/api/health`);
  const guarded = await get(`${target.appOrigin}${PROTECTED_PATH}`);
  const page = await get(`${target.appOrigin}/`);
  const problems = [
    ...apiProblems(health.observed),
    ...modeProblems(target.serviceMode, guarded.observed.status, guarded.body),
    ...pageProblems(
      page.observed,
      pageHeaders(readFileSync('apps/web/public/_headers', 'utf8')),
      sha256(page.body),
      expectedSha,
    ),
  ];
  if (problems.length > 0) throw new Error(`smoke check failed: ${problems.join('; ')}`);
  process.stdout.write('Smoke check: OK\n');
});
