// data.yml migrate up to NNNN (D-110): removes the migrations after NNNN from this job's own checkout,
// so the pinned `d1 migrations apply` that follows applies only those up to it. The number comes
// through env (UP_TO), already validated by data-inputs.ts, and is checked again here.
// Usage: node scripts/deploy/migrations-up-to.ts   (env: UP_TO)
import { readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { main, requireEnv } from './lib/cli.ts';
import { migrationsAfter } from './lib/migrations-up-to.ts';

const FOLDER = 'apps/api/migrations';

await main(() => {
  const upTo = requireEnv(process.env, 'UP_TO');
  const entries = readdirSync(FOLDER, { withFileTypes: true });
  // A link or a folder could carry an unlocked migration past the lock check: refused, never skipped.
  if (entries.some((entry) => !entry.isFile())) {
    throw new Error('the migrations folder holds something that is not a regular file');
  }
  const files = new Map(
    entries.map((entry) => [entry.name, readFileSync(join(FOLDER, entry.name), 'utf8')]),
  );
  const later = migrationsAfter(
    files,
    readFileSync(join(FOLDER, 'migrations.lock.json'), 'utf8'),
    upTo,
  );
  for (const name of later) rmSync(join(FOLDER, name));
  process.stdout.write(
    `Migrations up to ${upTo}: ${later.length} later one(s) left out${later.length > 0 ? ` (${later.join(', ')})` : ''}\n`,
  );
});
