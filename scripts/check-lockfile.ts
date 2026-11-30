// Fails if pnpm-lock.yaml locks any package to a non-registry source (D-054).
import { readFileSync } from 'node:fs';
import { countResolutions, nonRegistryResolutions } from './lib/lockfile.ts';

const lockfile = readFileSync('pnpm-lock.yaml', 'utf8');
const findings = nonRegistryResolutions(lockfile);
if (findings.length > 0) {
  process.stderr.write(
    `pnpm-lock.yaml locks packages to non-registry sources (D-054):\n${findings
      .map((finding) => `  - line ${finding.line}: ${finding.resolution}`)
      .join('\n')}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`Lockfile sources: OK (${countResolutions(lockfile)} registry packages)\n`);
}
