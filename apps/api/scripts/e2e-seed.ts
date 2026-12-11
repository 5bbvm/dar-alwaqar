// Usage (from apps/api): node scripts/e2e-seed.ts --persist-to <folder> --out <credentials.json>
// Prepares a fresh LOCAL database for the web app's end-to-end tests (T0.7 plan P4.2): applies the
// migrations in <folder>, then inserts the synthetic accounts of scripts/lib/e2e-seed.ts. The login
// codes and passwords go only to <credentials.json>, which must not exist yet and is readable by
// its owner only; nothing secret is printed. It never reaches a remote database.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import Argon2Init from '@phi-ag/argon2/node';
import { createPasswordHasher } from '../src/platform/crypto/password-hasher.ts';
import {
  buildSeedStatements,
  E2E_ACCOUNTS,
  localD1Args,
  localEnv,
  makeSeed,
  renderSeedSql,
} from './lib/e2e-seed.ts';

const { values } = parseArgs({
  options: { 'persist-to': { type: 'string' }, out: { type: 'string' } },
});
const persistTo = values['persist-to'];
const out = values.out;
if (persistTo === undefined || out === undefined) {
  process.stderr.write('Usage: node scripts/e2e-seed.ts --persist-to <folder> --out <file>\n');
  process.exit(2);
}

const wranglerBin = join(
  dirname(createRequire(import.meta.url).resolve('wrangler')),
  '..',
  'bin',
  'wrangler.js',
);
const d1 = (args: readonly string[]): void => {
  execFileSync(process.execPath, [wranglerBin, ...localD1Args(persistTo, args)], {
    cwd: process.cwd(),
    stdio: ['ignore', 'ignore', 'inherit'],
    env: { ...localEnv(process.env), WRANGLER_SEND_METRICS: 'false', CI: 'true' },
  });
};

d1(['d1', 'migrations', 'apply', 'DB']);

const argon2 = await Argon2Init();
const hasher = createPasswordHasher(() => argon2);
const seed = await makeSeed(E2E_ACCOUNTS, (password) => hasher.hash(password));

const folder = mkdtempSync(join(tmpdir(), 'dar-alwaqar-e2e-seed-'));
try {
  const file = join(folder, 'seed.sql');
  writeFileSync(file, renderSeedSql(buildSeedStatements(seed.rows, Date.now())), { mode: 0o600 });
  d1(['d1', 'execute', 'DB', '--file', file]);
} finally {
  rmSync(folder, { recursive: true, force: true });
}

writeFileSync(out, `${JSON.stringify(seed.credentials, null, 2)}\n`, { mode: 0o600, flag: 'wx' });
process.stdout.write(`Seeded ${seed.rows.length} synthetic accounts.\n`);
