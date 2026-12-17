// The erasure ledger's format (T0.8d, D-107): one object per erased person, outside the database, so a
// restored database can be told whom to erase again. The key holds everything the comparison needs:
// the opaque person ID and how they were erased. The body adds the time. Nothing else is recorded.
import { z } from 'zod';

const PREFIX = 'erasures/v1/';
export const LEDGER_PREFIX = PREFIX;

/** The person's status after the erasure, as `people` records it. */
export type ErasedAs = 'anonymised' | 'deleted';

export interface LedgerEntry {
  readonly personId: string;
  readonly erasedAs: ErasedAs;
}

const KEY = /^erasures\/v1\/([0-9a-f]{32})\/(anonymised|deleted)$/;

export const ledgerKey = ({ personId, erasedAs }: LedgerEntry): string =>
  `${PREFIX}${personId}/${erasedAs}`;

export const ledgerBody = (erasedAt: number): string => JSON.stringify({ v: 1, at: erasedAt });

/** The entry a key stands for, or null when the key is not one this code writes. */
export function parseLedgerKey(key: string): LedgerEntry | null {
  const [, personId, erasedAs] = KEY.exec(key) ?? [];
  if (personId === undefined || erasedAs === undefined) return null;
  return { personId, erasedAs: erasedAs as ErasedAs };
}

// ---- The operator's requests ----

export const DAY_MS = 86_400_000;
/** A claim older than this belongs to a run that was killed. */
export const CLAIM_MS = 10 * 60_000;
/** Work that began and then erased nobody for this long is given up. */
export const STALE_MS = 60 * 60_000;
/** Claims in a row without a result before the request is given up. */
export const MAX_ATTEMPTS = 5;
/** People erased by request in 24 hours: a stolen database token cannot empty the centre. */
export const MAX_ERASURES_PER_DAY = 5;
/** People one run of a reconciliation erases; the next run continues. */
export const ERASURES_PER_RUN = 20;

export const REQUEST_STATES = ['pending', 'done', 'refused', 'cancelled'] as const;
export type RequestState = (typeof REQUEST_STATES)[number];

export const OUTCOMES = [
  // Done.
  'erased',
  'already_erased',
  'previewed',
  'reconciled',
  // Refused. A reconciliation that had begun, and any `failed` request, may have erased people.
  'expired',
  'malformed',
  'failed',
  'service_open',
  'service_closed',
  'daily_limit',
  'unknown_person',
  'erased_otherwise',
  'no_admin_left',
  'count_changed',
  'ledger_empty',
  'missing_from_ledger',
  // Cancelled by a newer preview; work that had begun may be partly done.
  'superseded',
] as const;
export type Outcome = (typeof OUTCOMES)[number];

export interface Counts {
  readonly entries: number;
  readonly toErase: number;
  readonly missing: number;
  readonly unknown: number;
  readonly weaker: number;
  readonly noAdminLeft: boolean;
}

const flag = z.union([z.literal(0), z.literal(1)]).transform((value) => value === 1);
const common = {
  id: z.string(),
  allowNoAdmin: flag,
  allowEmptyLedger: flag,
  expectedMissing: z.number().int(),
  attempts: z.number(),
  startedAt: z.number().nullable(),
  progressAt: z.number().nullable(),
};

/** One request. Anything else in the table is refused as malformed. */
export const ErasureRequestRowSchema = z.discriminatedUnion('kind', [
  z.object({
    ...common,
    kind: z.literal('erase'),
    personId: z.string(),
    mode: z.enum(['anonymise', 'hard_delete']),
  }),
  z.object({ ...common, kind: z.literal('preview') }),
  z.object({ ...common, kind: z.literal('reconcile'), expectedCount: z.number().int() }),
]);
export type ErasureRequestRow = z.infer<typeof ErasureRequestRowSchema>;
