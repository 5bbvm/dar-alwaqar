// Writes the Worker's secrets for `wrangler deploy --secrets-file` (T0.8a plan §3.2 step 8, S3). JSON,
// never dotenv: dotenv would expand `$VAR` and let the process environment override values. The file is
// created with mode 0600 and holds exactly the target's required names. Nothing here prints a value.
import { writeFileSync } from 'node:fs';

export class SecretsFileError extends Error {
  override readonly name = 'SecretsFileError';
}

/**
 * Secrets the Worker runs without, set by the account holder when ready: the read-only analytics
 * token (D-109). Written only when GitHub holds a value.
 */
export const OPTIONAL_SECRET_NAMES = ['ANALYTICS_READ'] as const;

/** The file's content: exactly `names`, each a non-empty value from `source`, and `optional` when set. */
export function secretsJson(
  names: readonly string[],
  source: Readonly<Record<string, string | undefined>>,
  optional: readonly string[] = [],
): string {
  if (names.length === 0) throw new SecretsFileError('no secret names were given');
  const missing = names.filter((name) => (source[name] ?? '').trim() === '');
  if (missing.length > 0) {
    throw new SecretsFileError(`missing or empty secrets: ${missing.join(', ')}`);
  }
  const values: Record<string, string> = {};
  for (const name of names) values[name] = source[name] as string;
  for (const name of optional) {
    const value = source[name] ?? '';
    if (value.trim() !== '') values[name] = value;
  }
  return JSON.stringify(values);
}

/** Creates the file exclusively (it must not exist yet) and readable only by its owner. */
export function writeSecretsFile(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
}
