// The web app's source rules (D-091, D-100, D-117): no emoji in the UI, no physical left/right
// styling, and no Arabic text in code outside a catalogue.
// Scans every tracked or new (not ignored) file of the web app's UI surface.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { checkWebSource, formatSourceFinding } from './lib/web-source.ts';

const SURFACE =
  /^apps\/web\/(?:src\/.+\.(?:tsx?|css)|index\.html|public\/.+\.(?:webmanifest|json|svg|html))$/;

const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], {
  encoding: 'utf8',
})
  .split('\n')
  // Tests are not UI.
  .filter((file) => SURFACE.test(file) && !/\.test\.tsx?$/.test(file));

const findings = files.flatMap((file) => {
  try {
    return checkWebSource(file, readFileSync(file, 'utf8'));
  } catch {
    return []; // Listed by git but deleted in the working tree.
  }
});

if (findings.length > 0) {
  process.stderr.write(`${findings.map(formatSourceFinding).join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`Web source rules: OK (${files.length} files).\n`);
}
