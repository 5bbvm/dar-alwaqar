// The staging-smoke job, after a staging deploy: the suite in lib/staging-suite.ts, through Cloudflare
// Access. It holds the smoke credentials and no Cloudflare or Worker secret.
// Usage: node scripts/deploy/staging-smoke.ts <artifact dir>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MANIFEST_FILE, parseManifest } from './lib/artifact.ts';
import { main, UsageError } from './lib/cli.ts';
import { pageHeaders } from './lib/smoke.ts';
import { readCredentials, runStagingSuite } from './lib/staging-suite.ts';
import { readTarget } from './lib/target.ts';

await main(async () => {
  const [artifact = ''] = process.argv.slice(2);
  if (artifact === '') throw new UsageError('usage: staging-smoke.ts <artifact dir>');
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), 'staging');
  await runStagingSuite({
    origin: target.appOrigin,
    serviceMode: target.serviceMode,
    credentials: readCredentials(process.env),
    pageHeaders: pageHeaders(readFileSync('apps/web/public/_headers', 'utf8')),
    indexSha256: parseManifest(readFileSync(join(artifact, MANIFEST_FILE), 'utf8')).indexSha256,
    report: (line) => void process.stdout.write(`${line}\n`),
  });
  process.stdout.write('Staging smoke suite: OK\n');
});
