// Fails if a file that could change wrangler's or pnpm's behaviour next to a Cloudflare token is
// tracked or about to be (D-105). Part of `pnpm hygiene`.
import { execFileSync } from 'node:child_process';
import { trackedConfigFindings } from './lib/tracked-config.ts';

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  .filter((file) => file !== '');

const findings = trackedConfigFindings(files);
if (findings.length > 0) {
  process.stderr.write(
    `Files that must never be committed (D-105):\n${findings
      .map((finding) => `  - ${finding.file}: ${finding.rule}`)
      .join('\n')}\n`,
  );
  process.exitCode = 1;
} else {
  process.stdout.write(`Tracked config: OK (${files.length} files)\n`);
}
