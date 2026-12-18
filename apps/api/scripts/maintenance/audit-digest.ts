// Usage: age -d -i <key file> <backup>.age | pnpm --filter @dar-alwaqar/api audit:digest [--after N] [--up-to N] [--prev <hex>]
// The audit digest of a decrypted backup read from standard input (T0.8e, D-109): nothing is written to
// disk and no key is handled here. Prints the first and last row ID, the row count and the SHA-256.
// Runbook: docs/operations/observability.md. Use Git Bash or cmd: PowerShell 5.1 re-encodes pipes.
import { DigestInputError, digestOfBackup, parseDigestArgs } from '../lib/audit-digest.ts';

try {
  const options = parseDigestArgs(process.argv.slice(2));
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) chunks.push(chunk as Buffer);
  const result = await digestOfBackup(Buffer.concat(chunks).toString('utf8'), options);
  process.stdout.write(`${JSON.stringify(result)}\n`);
} catch (error) {
  // Our messages never repeat the input; anything else is reported by its name only.
  const message =
    error instanceof DigestInputError ? error.message : `Failed (${(error as Error).name}).`;
  process.stderr.write(`${message}\n`);
  process.exitCode = 1;
}
