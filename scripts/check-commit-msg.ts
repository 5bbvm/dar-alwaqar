// commit-msg hook: validates the message file git passes as the first argument (D-049, D-043).
import { readFileSync } from 'node:fs';
import { validateCommitMessage } from './lib/commit-msg.ts';

const file = process.argv[2];
if (file === undefined) {
  process.stderr.write('Usage: node scripts/check-commit-msg.ts <commit-message-file>\n');
  process.exit(1);
}

const errors = validateCommitMessage(readFileSync(file, 'utf8'));
if (errors.length > 0) {
  process.stderr.write(
    `Commit message rejected:\n${errors.map((error) => `  - ${error}`).join('\n')}\n`,
  );
  process.exitCode = 1;
}
