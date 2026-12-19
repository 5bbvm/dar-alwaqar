// The migrations a `data.yml` migrate up to NNNN leaves out (D-110, maintainer's answer A). wrangler
// has no "up to" option, so the job removes the later files from its own throwaway checkout and then
// runs the usual pinned apply. Every file is first checked against the migrations lock (D-072): only
// locked, unchanged migrations are ever applied. Node built-ins only: token jobs install wrangler alone.
import { createHash } from 'node:crypto';

const NAME = /^([0-9]{4})_[a-z0-9_]+\.sql$/;

export class UpToError extends Error {
  override readonly name = 'UpToError';
}

const hash = (content: string): string =>
  createHash('sha256').update(content.replaceAll('\r\n', '\n')).digest('hex');

/**
 * The migration files numbered after `upTo`, in order. Refuses unless every migration file is locked
 * with its hash, in the lock's order, and `upTo` is one of them.
 */
export function migrationsAfter(
  files: ReadonlyMap<string, string>,
  lockText: string,
  upTo: string,
): string[] {
  let lock: unknown;
  try {
    lock = JSON.parse(lockText);
  } catch {
    throw new UpToError('the migrations lock is not JSON');
  }
  const entries = (lock as { migrations?: unknown } | null)?.migrations;
  if (!Array.isArray(entries)) throw new UpToError('the migrations lock has no migrations');
  const names = [...files.keys()].filter((name) => NAME.test(name)).sort();
  if (entries.length !== names.length) {
    throw new UpToError('the migration files and the lock differ in number');
  }
  names.forEach((name, index) => {
    const entry = entries[index] as { name?: unknown; sha256?: unknown } | null;
    if (entry?.name !== name || entry.sha256 !== hash(files.get(name) ?? '')) {
      throw new UpToError(`${name} does not match the migrations lock`);
    }
  });
  const position = names.findIndex((name) => name.startsWith(`${upTo}_`));
  if (!/^[0-9]{4}$/.test(upTo) || position === -1) {
    throw new UpToError(`no migration ${upTo} in this checkout`);
  }
  return names.slice(position + 1);
}
