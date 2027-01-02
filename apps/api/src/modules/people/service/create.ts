// Creating a person, correcting their name or gender, and reading their display summary. This module has
// no routes: other modules reach people through its index, and add its statements to their batches.
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import {
  type EditablePerson,
  type NameAndGender,
  type NewPerson,
  NewPersonSchema,
  type PersonName,
  type PersonSummary,
} from '../model.ts';
import { createPeopleRepository, type PersonCondition } from '../repository.ts';

/** Creates an active person and returns their ID. Invalid input throws (callers validate first). */
export async function createPerson(
  deps: Pick<AppDeps, 'db'>,
  input: NewPerson,
  now: number = Date.now(),
): Promise<string> {
  const person = NewPersonSchema.parse(input);
  const id = randomId();
  const people = createPeopleRepository(deps.db);
  await people.commit([people.insert({ id, ...person, now })]);
  return id;
}

/**
 * The statement that creates a person whose ID the caller chose, and the condition its batch must carry:
 * the ID was never used. The input is already validated (`NewPersonSchema`).
 */
export function preparePerson(
  deps: Pick<AppDeps, 'db'>,
  person: NewPerson & { readonly id: string },
  now: number,
) {
  const people = createPeopleRepository(deps.db);
  return { onlyIf: people.neverExisted(person.id), insert: people.insert({ ...person, now }) };
}

/** An active person's name and gender with their version, or null. */
export const findEditablePerson = (
  deps: Pick<AppDeps, 'db'>,
  personId: string,
): Promise<EditablePerson | null> => createPeopleRepository(deps.db).findEditable(personId);

/** The correction's statement, and the subject its audit entry must carry (D-120). */
export function preparePersonUpdate(
  deps: Pick<AppDeps, 'db'>,
  person: EditablePerson & { readonly id: string },
  onlyIf: PersonCondition,
  now: number,
) {
  const people = createPeopleRepository(deps.db);
  return {
    subject: people.idAtVersion(person.id, person.version, onlyIf),
    update: people.update({ ...person, now }),
  };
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

/** As `getPersonNames`, for sentences about them (T3.1). The same rules for the caller. */
export async function getNamesAndGenders(
  deps: Pick<AppDeps, 'db'>,
  personIds: readonly string[],
): Promise<NameAndGender[]> {
  return createPeopleRepository(deps.db).namesAndGendersOf(personIds);
}
