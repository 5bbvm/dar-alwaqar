// Generated files of the API (D-059): the OpenAPI contract and the Worker runtime types.
// Usage (from apps/api):  node scripts/generated.ts write | check
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { buildContract } from './lib/contract.ts';

const mode = process.argv[2];
if (mode !== 'write' && mode !== 'check') {
  process.stderr.write('Usage: node scripts/generated.ts write | check\n');
  process.exit(2);
}

const CONTRACT = 'openapi.json';
const TYPES = 'worker-configuration.d.ts';
const read = (path: string): string => {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return '';
  }
};

// `wrangler types` writes only in place (its header records the command), so the check regenerates
// the file and restores the committed copy afterwards.
const committedTypes = read(TYPES);
execFileSync(process.execPath, ['node_modules/wrangler/bin/wrangler.js', 'types'], {
  stdio: ['ignore', 'ignore', 'inherit'],
  env: { ...process.env, WRANGLER_SEND_METRICS: 'false' },
});
const freshTypes = read(TYPES);
const contract = buildContract();

if (mode === 'write') {
  writeFileSync(CONTRACT, contract);
  process.stdout.write(`Wrote ${CONTRACT} and ${TYPES}\n`);
} else {
  writeFileSync(TYPES, committedTypes);
  const stale = [
    ...(read(CONTRACT) === contract ? [] : [CONTRACT]),
    ...(committedTypes === freshTypes ? [] : [TYPES]),
  ];
  if (stale.length > 0) {
    process.stderr.write(`Out of date: ${stale.join(', ')}. Run \`pnpm generate\` and commit.\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write('API generated files: up to date\n');
  }
}
