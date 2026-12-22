// The migrations lock (D-072): applied migrations are immutable. The lock records the SHA-256 of
// every migration; the check fails on an edited, removed, renamed, misnamed or unlocked migration.
import { createHash } from 'node:crypto';
import { z } from 'zod';

export const LOCK_FILE = 'migrations.lock.json';
const NAME = /^(\d{4})_[a-z0-9_]+\.sql$/;

/**
 * The generated breached-password data (D-076): tens of thousands of rows and no schema. Tests that
 * build a fresh database for every file leave these out; `blocklist-migrations.test.ts` applies them.
 */
export const isBlocklistData = (name: string): boolean =>
  /^\d{4}_password_blocklist_data\.sql$/.test(name);

const LockSchema = z
  .object({
    version: z.literal(1),
    migrations: z.array(
      z.object({ name: z.string().regex(NAME), sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
    ),
  })
  .refine(
    (lock) => new Set(lock.migrations.map((entry) => entry.name)).size === lock.migrations.length,
  );

export type MigrationLock = z.infer<typeof LockSchema>;

/** SHA-256 of the file with line endings normalised to LF, so a checkout's CRLF never matters. */
export function migrationHash(content: string): string {
  return createHash('sha256').update(content.replaceAll('\r\n', '\n')).digest('hex');
}

/** Parses the lock; malformed JSON, entries, names or duplicates are refused. */
export function parseLock(text: string): MigrationLock {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new Error(`${LOCK_FILE} is malformed.`);
  }
  const result = LockSchema.safeParse(value);
  if (!result.success) throw new Error(`${LOCK_FILE} is malformed.`);
  return result.data;
}

export function formatLock(lock: MigrationLock): string {
  return `${JSON.stringify(lock, null, 2)}\n`;
}

/** Name and numbering rules over the migration files, sorted by name. */
function nameProblems(names: readonly string[]): string[] {
  const problems: string[] = [];
  names.forEach((name, index) => {
    const match = NAME.exec(name);
    if (match === null) {
      problems.push(`${name}: the name must match NNNN_lowercase_name.sql`);
    } else if (Number(match[1]) !== index + 1) {
      problems.push(`${name}: migrations are numbered consecutively from 0001`);
    }
  });
  return problems;
}

/** Every problem with the migrations against the lock; empty means consistent. */
export function checkMigrations(files: ReadonlyMap<string, string>, lock: MigrationLock): string[] {
  const names = [...files.keys()].sort();
  const problems = nameProblems(names);
  const locked = new Map(lock.migrations.map((entry) => [entry.name, entry.sha256]));
  lock.migrations.forEach((entry, index) => {
    const content = files.get(entry.name);
    if (content === undefined) {
      problems.push(`${entry.name}: locked but missing (applied migrations are never removed)`);
    } else if (migrationHash(content) !== entry.sha256) {
      problems.push(`${entry.name}: changed after it was locked (add a new migration instead)`);
    } else if (names[index] !== entry.name) {
      problems.push(`${entry.name}: out of order with the lock`);
    }
  });
  for (const name of names) {
    if (!locked.has(name)) {
      problems.push(`${name}: not locked (run pnpm --filter @dar-alwaqar/api migrations:lock)`);
    }
  }
  return problems;
}

/** Appends the new migrations to the lock. Refuses when anything already locked is inconsistent. */
export function lockMigrations(
  files: ReadonlyMap<string, string>,
  lock: MigrationLock,
): MigrationLock {
  const names = [...files.keys()].sort();
  const problems = nameProblems(names);
  const lockedNames = new Set(lock.migrations.map((entry) => entry.name));
  const existing = checkMigrations(
    new Map([...files].filter(([name]) => lockedNames.has(name))),
    lock,
  );
  problems.push(...existing);
  const added = names.filter((name) => !lockedNames.has(name));
  if (added.some((name) => name < (lock.migrations.at(-1)?.name ?? ''))) {
    problems.push('a new migration sorts before an already locked one');
  }
  if (problems.length > 0) throw new Error(`Cannot lock:\n  ${problems.join('\n  ')}`);
  return {
    version: 1,
    migrations: [
      ...lock.migrations,
      ...added.map((name) => ({ name, sha256: migrationHash(files.get(name) ?? '') })),
    ],
  };
}
