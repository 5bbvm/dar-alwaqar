// Fails if any tracked or new (not ignored) source file disables type-checking.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { findNocheck, isSourceFile } from './lib/ts-directives.ts';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter(isSourceFile);

const findings = files.flatMap((file) => {
  try {
    return findNocheck(file, readFileSync(file, 'utf8'));
  } catch {
    return []; // Listed by git but deleted in the working tree.
  }
});

if (findings.length > 0) {
  process.stderr.write(`Type-checking may not be disabled per file:\n  ${findings.join('\n  ')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`No per-file type-check opt-outs (${files.length} source files).\n`);
}
