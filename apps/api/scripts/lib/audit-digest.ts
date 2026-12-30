// The audit digest of an opened backup (T0.8e, D-109), computed off the platform. Comparing the
// digests of two copies kept off-platform, up to the same row, shows whether any old audit row was
// rewritten in between. With `--after` and `--prev` it recomputes one nightly digest object exactly.
// Maintenance tooling (D-084): The input is decrypted
// children's data: no error message ever repeats any of it.
import { sha256Hex } from '../../src/platform/crypto/digest.ts';
import { type Backup, tablesAt } from './backup-import.ts';

/**
 * The hashed columns, in this order: the audit module's DIGEST_COLUMNS, copied because maintenance
 * tooling may not import a module (D-084). A test compares the two lists and the two encodings.
 */
export const DIGEST_COLUMNS = [
  'id',
  'occurred_at',
  'actor_id',
  'action',
  'subject_type',
  'subject_id',
  'request_id',
  'details',
] as const;

export class DigestInputError extends Error {
  override readonly name = 'DigestInputError';
}

export interface DigestOptions {
  /** Only rows with a greater ID (default 0: all). */
  readonly after?: number;
  /** Only rows up to this ID (default: all). */
  readonly upTo?: number;
  /** The previous digest's hash, to recompute one nightly digest. */
  readonly prev?: string | null;
}

export interface DigestResult {
  readonly firstId: number | null;
  readonly lastId: number | null;
  readonly rows: number;
  readonly sha256: string;
}

/** The canonical line of one audit row, as the nightly job hashes it. */
function canonical(values: readonly unknown[], positions: readonly number[]): string {
  return `${JSON.stringify(positions.map((position) => values[position]))}\n`;
}

/** The digest of the audit rows of an opened backup, which holds them in the order of their IDs. */
export async function digestOfBackup(
  backup: Pick<Backup, 'migrations' | 'tables'>,
  options: DigestOptions = {},
): Promise<DigestResult> {
  const spec = tablesAt(backup.migrations).find(({ name }) => name === 'audit_log');
  const table = backup.tables.find(({ name }) => name === 'audit_log');
  if (spec === undefined || table === undefined) {
    throw new DigestInputError('The backup holds no audit_log table.');
  }
  const positions = DIGEST_COLUMNS.map((column) => spec.columns.indexOf(column));
  if (positions.includes(-1)) throw new DigestInputError('The audit_log table lacks a column.');

  const after = options.after ?? 0;
  const upTo = options.upTo ?? Number.MAX_SAFE_INTEGER;
  const covered: string[] = [];
  let firstId: number | null = null;
  let lastId: number | null = null;
  for (const values of table.rows) {
    const id = values[positions[0] ?? 0];
    if (typeof id !== 'number') throw new DigestInputError('An audit row has no numeric ID.');
    if (id <= after || id > upTo) continue;
    firstId ??= id;
    lastId = id;
    covered.push(canonical(values, positions));
  }
  return {
    firstId,
    lastId,
    rows: covered.length,
    sha256: await sha256Hex(`${options.prev ?? ''}\n${covered.join('')}`),
  };
}

/** Parses `--file`, `--sha256`, `--after N`, `--up-to N` and `--prev <hex>`. */
export function parseDigestArgs(
  args: readonly string[],
): DigestOptions & { readonly file: string; readonly sha256: string } {
  const options: { file?: string; sha256?: string; after?: number; upTo?: number; prev?: string } =
    {};
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value = ''] = [args[index], args[index + 1]];
    if (flag === '--file' && value !== '') {
      options.file = value;
    } else if (flag === '--sha256' && value !== '') {
      options.sha256 = value;
    } else if (flag === '--prev') {
      if (!/^[0-9a-f]{64}$/.test(value))
        throw new DigestInputError('--prev takes a SHA-256 in hex.');
      options.prev = value;
    } else if (flag === '--after' || flag === '--up-to') {
      if (!/^\d{1,15}$/.test(value)) throw new DigestInputError(`${flag} takes a row ID.`);
      options[flag === '--after' ? 'after' : 'upTo'] = Number(value);
    } else {
      throw new DigestInputError(USAGE);
    }
  }
  const { file, sha256 } = options;
  if (file === undefined || sha256 === undefined) throw new DigestInputError(USAGE);
  return { ...options, file, sha256 };
}
const USAGE =
  'Usage: audit:digest --file <backup> --sha256 <recorded hex> [--after N] [--up-to N] [--prev <hex>]';
