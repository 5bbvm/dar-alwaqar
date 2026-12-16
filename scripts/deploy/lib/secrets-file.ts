// Writes the Worker's secrets for `wrangler deploy --secrets-file` (T0.8a plan §3.2 step 8, S3). JSON,
// never dotenv: dotenv would expand `$VAR` and let the process environment override values. The file is
// created with mode 0600 and holds exactly the target's required names. Nothing here prints a value.
import { writeFileSync } from 'node:fs';

export class SecretsFileError extends Error {
  override readonly name = 'SecretsFileError';
}

/** The file's content: exactly `names`, each a non-empty value from `source`. */
export function secretsJson(
  names: readonly string[],
  source: Readonly<Record<string, string | undefined>>,
): string {
  if (names.length === 0) throw new SecretsFileError('no secret names were given');
  const missing = names.filter((name) => (source[name] ?? '').trim() === '');
  if (missing.length > 0) {
    throw new SecretsFileError(`missing or empty secrets: ${missing.join(', ')}`);
  }
  const values: Record<string, string> = {};
  for (const name of names) values[name] = source[name] as string;
  return JSON.stringify(values);
}

/** Creates the file exclusively (it must not exist yet) and readable only by its owner. */
export function writeSecretsFile(path: string, content: string): void {
  writeFileSync(path, content, { mode: 0o600, flag: 'wx' });
}
