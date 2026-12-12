// Creating a person and reading their display summary. There are no routes yet: other modules
// reach people through the module's index.
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { type NewPerson, NewPersonSchema, type PersonName, type PersonSummary } from '../model.ts';
import { createPeopleRepository } from '../repository.ts';

/** Creates an active person and returns their ID. Invalid input throws (callers validate first). */
export async function createPerson(
  deps: Pick<AppDeps, 'db'>,
  input: NewPerson,
  now: number = Date.now(),
): Promise<string> {
  const person = NewPersonSchema.parse(input);
  const id = randomId();
  await createPeopleRepository(deps.db).insert({ id, ...person, now });
  return id;
}

/** The person's display summary, or null when there is no such person. */
export function getPersonSummary(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
): Promise<PersonSummary | null> {
  return createPeopleRepository(deps.db).findSummary(personId);
}

/**
 * The names of the active people among `personIds`, in one statement, in no particular order.
 * Unknown and erased people are left out. An empty list reads nothing.
 *
 * It authorizes nothing: the caller must already be allowed to see every ID it passes, and must
 * never pass IDs taken from the request. Children's names come through here too.
 */
export async function getPersonNames(
  deps: Pick<AppDeps, 'db'>,
  personIds: readonly string[],
): Promise<PersonName[]> {
  if (personIds.length === 0) return [];
  return createPeopleRepository(deps.db).namesOf(personIds);
}
