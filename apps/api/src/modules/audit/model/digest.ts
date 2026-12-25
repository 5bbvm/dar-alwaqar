// The audit log's digest chain (T0.8e, D-109; D-104 answer 19): what a digest object holds, and the
// canonical form of a row that is hashed. Pure: the hashing and the storage are the service's.
//
// Each night's digest covers the rows added since the previous one and that digest's own hash:
//   sha256 = SHA-256(prev ?? '' + '\n' + one canonical line per row with fromId < id <= lastId)
// and the whole log up to its last row, so the oldest rows stay covered after the first digests
// expire with the bucket's lifecycle (40 days):
//   allSha256 = SHA-256('' + '\n' + one canonical line per row with id <= lastId)
// A chain starts again (prev null, from the first row) only when the previous one failed to verify,
// so a rewrite shows once, as a mismatch, and the chain then covers the log as it now stands.
import { z } from 'zod';

export const DIGEST_PREFIX = 'digests/v1/';
const KEY = /^digests\/v1\/(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})Z-[0-9a-f]{8}\.json$/;

/**
 * `first`: no digest existed. `match`: every digest of the current chain still matches the log.
 * `mismatch`: one did not, or a digest object was malformed; the chain starts again.
 */
export const DIGEST_CHECKS = ['first', 'match', 'mismatch'] as const;
export type DigestCheck = (typeof DIGEST_CHECKS)[number];

const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
const ROW_ID = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

export const DigestSchema = z.strictObject({
  v: z.literal(1),
  takenAt: z.number().int().min(0),
  /** The previous digest's hash; null where a chain starts. */
  prev: HEX64.nullable(),
  /** The rows covered are those with fromId < id <= lastId. */
  fromId: ROW_ID,
  lastId: ROW_ID,
  rows: ROW_ID,
  sha256: HEX64,
  /** Every row with id <= lastId: what `audit:digest --up-to <lastId>` prints. */
  allSha256: HEX64,
  check: z.enum(DIGEST_CHECKS),
});
export type Digest = z.infer<typeof DigestSchema>;

/**
 * The hashed columns, in this order: fixed, so a column added later does not change old digests. The
 * operator command `audit:digest` keeps its own copy, and a test compares the two.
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

export interface CanonicalRow {
  readonly id: number;
  readonly occurredAt: number;
  readonly actorId: string | null;
  readonly action: string;
  readonly subjectType: string;
  readonly subjectId: string;
  readonly requestId: string;
  readonly details: string;
}

/** One row as hashed: a JSON array in DIGEST_COLUMNS order, then a newline. */
export const canonicalLine = (row: CanonicalRow): string =>
  `${JSON.stringify([
    row.id,
    row.occurredAt,
    row.actorId,
    row.action,
    row.subjectType,
    row.subjectId,
    row.requestId,
    row.details,
  ])}\n`;

/** The text one digest hashes. */
export const chainText = (prev: string | null, lines: readonly string[]): string =>
  `${prev ?? ''}\n${lines.join('')}`;

export function digestKey(takenAt: number, random: string): string {
  const time = new Date(takenAt).toISOString().slice(0, 19).replaceAll(':', '-');
  return `${DIGEST_PREFIX}${time}Z-${random.slice(0, 8)}.json`;
}

/** When the digest under this key was written, or null when it is not a digest's key. */
export function digestTime(key: string): number | null {
  const match = KEY.exec(key);
  if (match === null) return null;
  const time = Date.parse(`${match[1]}T${match[2]}:${match[3]}:${match[4]}Z`);
  return Number.isNaN(time) ? null : time;
}
