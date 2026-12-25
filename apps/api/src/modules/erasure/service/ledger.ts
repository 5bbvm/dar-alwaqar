// The ledger compared with the database (T0.8d, D-107). An erased person's `people` row stays as a
// tombstone and commits with the erasure, so it is the atomic record (D-027) and needs no outbox
// table. The comparison finds both kinds of difference:
// - `missing`: a tombstone that is not in the ledger yet. It is written there.
// - `revived`: someone the ledger says was erased and the database says is active: a restore
//   brought them back.
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import { getPersonStatuses, listTombstones, type Tombstone } from '../../people/index.ts';
import {
  LEDGER_PREFIX,
  type LedgerEntry,
  ledgerBody,
  ledgerKey,
  parseLedgerKey,
} from '../model.ts';

export interface Comparison {
  /** People in the ledger. */
  readonly entries: number;
  readonly missing: readonly Tombstone[];
  readonly revived: readonly LedgerEntry[];
  /** People in the ledger with no row at all: the restored copy is older than they are. */
  readonly unknown: number;
  /** Deleted according to the ledger, but only anonymised here: that cannot be repeated (D-089). */
  readonly weaker: number;
}

/** The ledger holds a key this code never writes: another bucket, or a newer version's format. */
export class LedgerShapeError extends Error {
  override readonly name = 'LedgerShapeError';
}

/** One entry per person; a person recorded both ways counts as deleted, the stronger erasure. */
async function readLedger(store: ObjectStore) {
  const keys = new Set(await store.listKeys(LEDGER_PREFIX));
  const people = new Map<string, LedgerEntry>();
  for (const key of keys) {
    const entry = parseLedgerKey(key);
    if (entry === null) throw new LedgerShapeError('The ledger holds an unexpected key.');
    if (people.get(entry.personId)?.erasedAs !== 'deleted') people.set(entry.personId, entry);
  }
  return { keys, people };
}

export async function compareLedger(
  deps: Pick<AppDeps, 'db'>,
  store: ObjectStore,
): Promise<Comparison> {
  // The ledger first: an erasure that commits in between then shows as `missing`, which is harmless,
  // and never as `revived`.
  const { keys, people } = await readLedger(store);
  const tombstones = await listTombstones(deps);
  const statuses = await getPersonStatuses(deps, [...people.keys()]);
  return {
    entries: people.size,
    missing: tombstones.filter((tombstone) => !keys.has(ledgerKey(tombstone))),
    revived: [...people.values()].filter(({ personId }) => statuses.get(personId) === 'active'),
    unknown: [...people.keys()].filter((personId) => !statuses.has(personId)).length,
    weaker: [...people.values()].filter(
      ({ personId, erasedAs }) => erasedAs === 'deleted' && statuses.get(personId) === 'anonymised',
    ).length,
  };
}

/** Records tombstones in the ledger. An entry that is already there counts as written. */
export async function writeToLedger(
  store: ObjectStore,
  tombstones: readonly Tombstone[],
): Promise<void> {
  for (const tombstone of tombstones) {
    await store.putIfAbsent(ledgerKey(tombstone), ledgerBody(tombstone.erasedAt));
  }
}
