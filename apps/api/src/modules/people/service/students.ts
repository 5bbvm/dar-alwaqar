// Who is a student (T1.3a). The `students` table belongs to this module, next to `people`, so every module
// about a child can refer to it; the endpoint that creates one is the enrollment module's.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import type { NewPerson } from '../model.ts';
import { createPeopleRepository, type PersonCondition } from '../repository.ts';
import { preparePerson } from './create.ts';

/** As `preparePerson`, for a person who is a student: the statements and the condition they need. */
export function prepareStudent(
  deps: Pick<AppDeps, 'db'>,
  person: NewPerson & { readonly id: string },
  now: number,
) {
  const { onlyIf, insert } = preparePerson(deps, person, now);
  return {
    onlyIf,
    statements: [insert, createPeopleRepository(deps.db).insertStudent(person.id, now)],
  };
}

/** A condition for another module's batch: this person is a student and has not been erased (T1.3b). */
export const activeStudent = (deps: Pick<AppDeps, 'db'>, personId: string): PersonCondition =>
  createPeopleRepository(deps.db).activeStudent(personId);

/** For another module's batch: of the people another SELECT names, those who have not been erased (T2.2). */
export const activeAmong = (deps: Pick<AppDeps, 'db'>, ids: PersonCondition): PersonCondition =>
  createPeopleRepository(deps.db).activeAmong(ids);

/**
 * The students' erasure participant (D-089). Anonymising keeps the row, which holds no personal data, so
 * the child's history keeps its reference; a hard delete removes it.
 */
export function createStudentsErasure(deps: Pick<AppDeps, 'db'>): ErasureParticipant {
  const people = createPeopleRepository(deps.db);
  return {
    name: 'students',
    columns: [{ table: 'students', column: 'person_id', kind: 'subject' }],
    anonymise: async () => [],
    hardDelete: async (personId) => [people.deleteStudent(personId)],
  };
}
