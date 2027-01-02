// The inbox's erasure participant (D-089, D-119): both modes delete every notice to the person and about them.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createNotificationsRepository } from '../repository.ts';

export function createNotificationsErasure(deps: Pick<AppDeps, 'db'>): ErasureParticipant {
  const { deleteOf } = createNotificationsRepository(deps.db);
  return {
    name: 'notifications',
    columns: [
      { table: 'notifications', column: 'person_id', kind: 'subject' },
      { table: 'notifications', column: 'student_id', kind: 'subject' },
    ],
    anonymise: async (personId) => deleteOf(personId),
    hardDelete: async (personId) => deleteOf(personId),
  };
}
