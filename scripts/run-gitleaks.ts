// Runs gitleaks in one of three modes and fails closed when the binary is missing (D-046).
// Usage: node scripts/run-gitleaks.ts staged|history|dir
import { execFileSync, spawnSync } from 'node:child_process';
import { gitleaksArgs, installHint, isScanMode } from './lib/gitleaks.ts';

const mode = process.argv[2];
if (!isScanMode(mode)) {
  process.stderr.write('Usage: node scripts/run-gitleaks.ts staged|history|dir\n');
  process.exit(1);
}

if (mode === 'history') {
  try {
    execFileSync('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { stdio: 'ignore' });
  } catch {
    process.stdout.write('gitleaks history: no commits yet.\n');
    process.exit(0);
  }
}

const binary = process.env['GITLEAKS_BIN'] ?? 'gitleaks';
const result = spawnSync(binary, gitleaksArgs(mode), { stdio: 'inherit' });
if (result.error !== undefined) {
  process.stderr.write(`${installHint()}\n`);
  process.exit(1);
}
process.exitCode = result.status ?? 1;
