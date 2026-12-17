// Who is erased, for the erasure ledger (T0.8d, D-107): opaque IDs, statuses and times only.
import type { AppDeps } from '../../../platform/http/types.ts';
import type { PersonStatus, Tombstone } from '../model.ts';
import { createPeopleRepository } from '../repository.ts';

/** Every erased person, oldest first. */
export const listTombstones = (deps: Pick<AppDeps, 'db'>): Promise<Tombstone[]> =>
  createPeopleRepository(deps.db).tombstones();

/** The status of each of these people; an ID with no row is absent. */
export async function getPersonStatuses(
  deps: Pick<AppDeps, 'db'>,
  ids: readonly string[],
): Promise<ReadonlyMap<string, PersonStatus>> {
  const rows = ids.length === 0 ? [] : await createPeopleRepository(deps.db).statusesOf(ids);
  return new Map(rows.map(({ id, status }) => [id, status]));
}
