// What attendance answers to the modules below it (T2.2): enrollment asks before it ends a stay, and the
// erasure of a student removes or keeps the rows.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AttendanceUse } from '../../enrollment/index.ts';
import { createAttendanceRepository } from '../repository.ts';
import type { Deps } from './actor.ts';

export const createAttendanceUse: AttendanceUse = (deps) => {
  const { noneFrom, dayAfterLast } = createAttendanceRepository(deps.db);
  return { noneFrom, dayAfterLast };
};

/** Anonymising keeps the rows, which then name nobody (D-089, D-119); a hard delete removes them. */
export function createAttendanceErasure(deps: Deps): ErasureParticipant {
  const { deleteOf } = createAttendanceRepository(deps.db);
  return {
    name: 'attendance',
    columns: [{ table: 'attendance', column: 'student_id', kind: 'subject' }],
    anonymise: async () => [],
    hardDelete: async (personId) => [deleteOf(personId)],
  };
}
