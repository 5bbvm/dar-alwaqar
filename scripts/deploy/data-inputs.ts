// data.yml's first job (no environment): validates the inputs, and for any production action that
// ci.yml passed for this commit (T0.8a plan §3.5). Outputs only validated values.
// Usage: node scripts/deploy/data-inputs.ts
//        (inputs through env: INPUT_ENVIRONMENT, INPUT_CONFIRM, INPUT_ACTION, INPUT_FIX_PATH,
//         INPUT_UP_TO, INPUT_RESTORE_POINT)
import { main, requireEnv, writeOutput } from './lib/cli.ts';
import { ciPassedFor } from './lib/github.ts';
import { validateDataInputs } from './lib/inputs.ts';

await main(async () => {
  const env = process.env;
  const inputs = validateDataInputs({
    ref: requireEnv(env, 'GITHUB_REF'),
    environment: env['INPUT_ENVIRONMENT'] ?? '',
    confirm: env['INPUT_CONFIRM'] ?? '',
    action: env['INPUT_ACTION'] ?? '',
    fixPath: env['INPUT_FIX_PATH'] ?? '',
    upTo: env['INPUT_UP_TO'] ?? '',
    restorePoint: env['INPUT_RESTORE_POINT'] ?? '',
  });
  if (inputs.environment === 'production') {
    const passed = await ciPassedFor(
      requireEnv(env, 'GITHUB_REPOSITORY'),
      requireEnv(env, 'GITHUB_SHA'),
      requireEnv(env, 'GITHUB_TOKEN'),
    );
    if (!passed) throw new Error('ci.yml has not passed on a push to main for this commit');
  }
  writeOutput(env, 'environment', inputs.environment);
  writeOutput(env, 'action', inputs.action);
  writeOutput(env, 'fix_path', inputs.fixPath);
  writeOutput(env, 'up_to', inputs.upTo);
  writeOutput(env, 'restore_kind', inputs.restoreKind);
  writeOutput(env, 'restore_point', inputs.restorePoint);
  writeOutput(env, 'needs_closed', String(inputs.needsClosed));
  process.stdout.write(`Data inputs: OK (${inputs.environment}, ${inputs.action})\n`);
});
