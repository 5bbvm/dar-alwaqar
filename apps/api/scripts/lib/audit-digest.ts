// The audit digest of a decrypted backup (T0.8e, D-109), computed off the platform. Comparing the
// digests of two copies kept off-platform, up to the same row, shows whether any old audit row was
// rewritten in between. With `--after` and `--prev` it recomputes one nightly digest object exactly.
// Maintenance tooling (D-084): Node built-ins and platform/crypto only. The input is decrypted
// children's data: no error message ever repeats any of it.
import { sha256Hex } from '../../src/platform/crypto/digest.ts';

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

interface HeaderTable {
  readonly name: string;
  readonly columns: readonly string[];
  readonly rows: number;
}

function parseLine(line: string, what: string): unknown {
  try {
    return JSON.parse(line) as unknown;
  } catch {
    throw new DigestInputError(`The ${what} is not valid JSON.`);
  }
}

function readHeader(line: string): readonly HeaderTable[] {
  const header = parseLine(line, 'first line') as { format?: unknown; tables?: unknown } | null;
  if (header?.format !== 1 || !Array.isArray(header.tables)) {
    throw new DigestInputError('This is not a backup of format 1 (decrypt it first).');
  }
  return header.tables.map((table: unknown) => {
    const { name, columns, rows } = (table ?? {}) as Record<string, unknown>;
    if (
      typeof name !== 'string' ||
      !Array.isArray(columns) ||
      !columns.every((column) => typeof column === 'string') ||
      typeof rows !== 'number' ||
      !Number.isSafeInteger(rows) ||
      rows < 0
    ) {
      throw new DigestInputError('The header lists a table it does not describe.');
    }
    return { name, columns: columns as string[], rows };
  });
}

/** The canonical line of one audit row, as the nightly job hashes it. */
function canonical(values: readonly unknown[], positions: readonly number[]): string {
  return `${JSON.stringify(positions.map((position) => values[position]))}\n`;
}

/** The digest of the audit rows in a decrypted backup's text. Refuses a cut or foreign file. */
export async function digestOfBackup(
  text: string,
  options: DigestOptions = {},
): Promise<DigestResult> {
  // Windows tools may add a byte-order mark and carriage returns.
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/);
  while (lines.at(-1) === '') lines.pop();
  const [first, ...rest] = lines;
  if (first === undefined) throw new DigestInputError('The input is empty.');
  const tables = readHeader(first);
  const total = tables.reduce((sum, table) => sum + table.rows, 0);
  const end = parseLine(rest.at(-1) ?? '', 'last line') as { end?: unknown; rows?: unknown } | null;
  if (end?.end !== true || end.rows !== total || rest.length !== total + 1) {
    throw new DigestInputError('The file is cut or altered: its last line does not close it.');
  }
  let offset = 0;
  let audit: { table: HeaderTable; start: number } | null = null;
  for (const table of tables) {
    if (table.name === 'audit_log') audit = { table, start: offset };
    offset += table.rows;
  }
  if (audit === null) throw new DigestInputError('The backup holds no audit_log table.');
  const positions = DIGEST_COLUMNS.map((column) => audit.table.columns.indexOf(column));
  if (positions.includes(-1)) throw new DigestInputError('The audit_log table lacks a column.');

  const after = options.after ?? 0;
  const upTo = options.upTo ?? Number.MAX_SAFE_INTEGER;
  const covered: string[] = [];
  let firstId: number | null = null;
  let lastId: number | null = null;
  for (let index = 0; index < audit.table.rows; index += 1) {
    const values = parseLine(rest[audit.start + index] ?? '', 'audit row');
    if (!Array.isArray(values)) throw new DigestInputError('An audit row is not an array.');
    const id = values[positions[0] ?? 0];
    if (typeof id !== 'number' || !Number.isSafeInteger(id)) {
      throw new DigestInputError('An audit row has no numeric ID.');
    }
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

/** Parses `--after N`, `--up-to N` and `--prev <hex>`. */
export function parseDigestArgs(args: readonly string[]): DigestOptions {
  const options: { after?: number; upTo?: number; prev?: string } = {};
  for (let index = 0; index < args.length; index += 2) {
    const [flag, value = ''] = [args[index], args[index + 1]];
    if (flag === '--prev') {
      if (!/^[0-9a-f]{64}$/.test(value))
        throw new DigestInputError('--prev takes a SHA-256 in hex.');
      options.prev = value;
    } else if (flag === '--after' || flag === '--up-to') {
      if (!/^\d{1,15}$/.test(value)) throw new DigestInputError(`${flag} takes a row ID.`);
      options[flag === '--after' ? 'after' : 'upTo'] = Number(value);
    } else {
      throw new DigestInputError(
        'Usage: audit:digest [--after N] [--up-to N] [--prev <hex>] < backup',
      );
    }
  }
  return options;
}
