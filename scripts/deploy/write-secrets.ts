// Token jobs: writes the Worker's secrets file from this step's environment (T0.8a plan §3.2 step 8).
// Prints names only.
// Usage: node scripts/deploy/write-secrets.ts <staging|production> <file>
import { readFileSync } from 'node:fs';
import { main, UsageError } from './lib/cli.ts';
import { OPTIONAL_SECRET_NAMES, secretsJson, writeSecretsFile } from './lib/secrets-file.ts';
import { isDeployEnvironment, readTarget } from './lib/target.ts';

await main(() => {
  const [environment = '', file = ''] = process.argv.slice(2);
  if (!isDeployEnvironment(environment) || file === '') {
    throw new UsageError('usage: write-secrets.ts <staging|production> <file>');
  }
  const target = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), environment);
  const content = secretsJson(target.requiredSecrets, process.env, OPTIONAL_SECRET_NAMES);
  writeSecretsFile(file, content);
  // Names only, never a value.
  const written = Object.keys(JSON.parse(content) as Record<string, string>);
  process.stdout.write(`Secrets file written: ${written.join(', ')}\n`);
});
