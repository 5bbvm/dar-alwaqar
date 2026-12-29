// Finding people by name (T1.3a). The caller decides who may be found and passes their IDs: this module
// knows names, not roles. An admin's text is folded like the stored key, so spelling variants match.
import type { AppDeps } from '../../../platform/http/types.ts';
import { type PeoplePage, type PersonName, toSearchKey } from '../model.ts';
import { createPeopleRepository } from '../repository.ts';

/** Enough to warn that someone with this name exists. */
const SAME_NAME_LIMIT = 5;

export const listPeople = (
  deps: Pick<AppDeps, 'db'>,
  ids: readonly string[],
  search: string,
  offset: number,
): Promise<PeoplePage> => createPeopleRepository(deps.db).page(ids, toSearchKey(search), offset);

export async function findSameName(
  deps: Pick<AppDeps, 'db'>,
  fullName: string,
): Promise<PersonName[]> {
  const key = toSearchKey(fullName);
  return key === '' ? [] : createPeopleRepository(deps.db).sameName(key, SAME_NAME_LIMIT);
}

/** The IDs of every student, or of the students among `among`. */
export const studentIds = (
  deps: Pick<AppDeps, 'db'>,
  among: readonly string[] | null = null,
): Promise<string[]> => createPeopleRepository(deps.db).studentIds(among);
