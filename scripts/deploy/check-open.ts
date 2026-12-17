// Before a rollback: asks the live app whether it is closed, and refuses if so (T0.8d, D-107). The
// checkout alone cannot tell: it may already say open while the closed version is still live. Only
// that one answer refuses. A release too broken to answer must still be possible to roll back.
// Usage: node scripts/deploy/check-open.ts <staging|production>
import { readFileSync } from 'node:fs';
import { main, UsageError } from './lib/cli.ts';
import { type Answer, liveMode, PROTECTED_PATH } from './lib/smoke.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

await main(async () => {
  const [environment = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment)) {
    throw new UsageError('usage: check-open.ts <staging|production>');
  }
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), environment);
  const ask = async (): Promise<Answer> => {
    const response = await fetch(`${target.appOrigin}${PROTECTED_PATH}`, {
      // Cloudflare refuses some default agents, and that answer would read as "not closed".
      headers: { 'user-agent': 'dar-alwaqar-deploy-check' },
      redirect: 'manual',
      signal: AbortSignal.timeout(15_000),
    });
    return { status: response.status, body: new Uint8Array(await response.arrayBuffer()) };
  };
  const mode = await liveMode(ask, () => new Promise((resolve) => setTimeout(resolve, 5_000)));
  if (mode === 'closed') {
    throw new Error('the live service is closed: a rollback could open it (D-107)');
  }
  process.stdout.write(`The live service is not closed (${mode}).\n`);
});
