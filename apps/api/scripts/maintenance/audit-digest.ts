// Usage: pnpm --filter @dar-alwaqar/api audit:digest --file <backup> --sha256 <recorded hex> [--after N] [--up-to N] [--prev <hex>]
// The audit digest of an encrypted backup of either format (T0.8e, D-109; T2.0, D-130). Refuses a backup
// whose SHA-256 is not the recorded one, as the importer does. Then asks for the
// environment's age private key with hidden input and decrypts in memory: nothing is written to disk.
// Prints the backup's own SHA-256, environment and time, then the first and last row ID, the row count and
// the digest. A backup that prints them is whole and opens with that key.
// Runbooks: docs/operations/observability.md and backup-keys.md.
import { AgeKeyError } from '../../src/platform/crypto/age.ts';
import { DigestInputError, digestOfBackup, parseDigestArgs } from '../lib/audit-digest.ts';
import { assertRecorded, openBackup, readBackupFile } from '../lib/backup-file.ts';
import { BackupFileError } from '../lib/backup-import.ts';
import { PromptError, readHidden } from '../lib/hidden-prompt.ts';

try {
  const { file, sha256, ...options } = parseDigestArgs(process.argv.slice(2));
  const held = readBackupFile(file);
  assertRecorded(held, sha256);
  const backup = await openBackup(
    held,
    (
      await readHidden(
        'Age private key of this environment (hidden): ',
        process.stdin,
        process.stderr,
      )
    ).trim(),
  );
  const { environment, takenAt } = backup;
  const digest = await digestOfBackup(backup, options);
  process.stdout.write(
    `${JSON.stringify({ backup: held.sha256, environment, takenAt: new Date(takenAt).toISOString(), ...digest })}\n`,
  );
} catch (error) {
  // Our messages never repeat the input; anything else is reported by its name only.
  const ours =
    error instanceof DigestInputError ||
    error instanceof BackupFileError ||
    error instanceof AgeKeyError ||
    error instanceof PromptError;
  process.stderr.write(`${ours ? error.message : `Failed (${(error as Error).name}).`}\n`);
  process.exitCode = 1;
}
