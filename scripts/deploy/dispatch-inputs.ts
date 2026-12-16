// deploy.yml's first job (no environment): validates the inputs and, for a production deploy, that
// ci.yml passed on a push to main for exactly this commit (T0.8a plan §3.3).
// Usage: node scripts/deploy/dispatch-inputs.ts   (inputs through env: INPUT_ACTION, INPUT_CONFIRM)
import { main, requireEnv, writeOutput } from './lib/cli.ts';
import { ciPassedFor } from './lib/github.ts';
import { validateDeployInputs } from './lib/inputs.ts';

await main(async () => {
  const env = process.env;
  const action = validateDeployInputs({
    ref: requireEnv(env, 'GITHUB_REF'),
    action: env['INPUT_ACTION'] ?? '',
    confirm: env['INPUT_CONFIRM'] ?? '',
  });
  if (action === 'deploy') {
    const passed = await ciPassedFor(
      requireEnv(env, 'GITHUB_REPOSITORY'),
      requireEnv(env, 'GITHUB_SHA'),
      requireEnv(env, 'GITHUB_TOKEN'),
    );
    if (!passed) throw new Error('ci.yml has not passed on a push to main for this commit');
  }
  writeOutput(env, 'action', action);
  process.stdout.write(`Dispatch inputs: OK (${action})\n`);
});
