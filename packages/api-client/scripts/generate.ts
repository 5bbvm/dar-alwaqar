// Usage (from packages/api-client):  node scripts/generate.ts write | check
import { readFileSync, writeFileSync } from 'node:fs';
import { buildSchema } from './lib/schema.ts';

const mode = process.argv[2];
if (mode !== 'write' && mode !== 'check') {
  process.stderr.write('Usage: node scripts/generate.ts write | check\n');
  process.exit(2);
}

const CONTRACT = '../../apps/api/openapi.json';
const SCHEMA = 'src/schema.gen.ts';

const schema = await buildSchema(readFileSync(CONTRACT, 'utf8'));
if (mode === 'write') {
  writeFileSync(SCHEMA, schema);
  process.stdout.write(`Wrote ${SCHEMA}\n`);
} else {
  let committed = '';
  try {
    committed = readFileSync(SCHEMA, 'utf8');
  } catch {
    // Missing counts as out of date.
  }
  if (committed !== schema) {
    process.stderr.write(`Out of date: ${SCHEMA}. Run \`pnpm generate\` and commit.\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write('API client schema: up to date\n');
  }
}
