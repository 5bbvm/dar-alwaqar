// The erasure ledger's format (T0.8d, D-107): one object per erased person, outside the database, so a
// restored database can be told whom to erase again. The key holds everything the comparison needs:
// the opaque person ID and how they were erased. The body adds the time. Nothing else is recorded.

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
