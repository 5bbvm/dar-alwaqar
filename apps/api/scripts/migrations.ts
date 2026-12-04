// Usage (from apps/api): node scripts/migrations.ts check | lock
// `check` is part of `pnpm contract`; `lock` records new migrations after you write them (D-072).
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  checkMigrations,
  formatLock,
  LOCK_FILE,
  lockMigrations,
  parseLock,
} from './lib/migrations.ts';

const DIR = 'migrations';
const mode = process.argv[2];
if (mode !== 'check' && mode !== 'lock') {
  process.stderr.write('Usage: node scripts/migrations.ts check | lock\n');
  process.exit(2);
}

const files = new Map(
  readdirSync(DIR)
    .filter((name) => name.endsWith('.sql'))
    .map((name) => [name, readFileSync(join(DIR, name), 'utf8')] as const),
);
const lockPath = join(DIR, LOCK_FILE);
const lock = parseLock(readFileSync(lockPath, 'utf8'));

if (mode === 'check') {
  const problems = checkMigrations(files, lock);
  if (problems.length > 0) {
    process.stderr.write(`Migrations:\n  ${problems.join('\n  ')}\n`);
    process.exitCode = 1;
  } else {
    process.stdout.write(`Migrations: OK (${files.size} locked)\n`);
  }
} else {
  const next = lockMigrations(files, lock);
  writeFileSync(lockPath, formatLock(next));
  process.stdout.write(
    `Locked ${next.migrations.length - lock.migrations.length} new migration(s).\n`,
  );
}
