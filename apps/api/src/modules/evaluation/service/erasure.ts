// The evaluation's erasure participant (D-089, D-119). Anonymising keeps the grades, which then name nobody, and
// removes every text a teacher wrote; a hard delete removes the rows.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createEvaluationRepository } from '../repository.ts';

export function createEvaluationErasure(deps: Pick<AppDeps, 'db'>): ErasureParticipant {
  const { eraseTexts, deleteOf } = createEvaluationRepository(deps.db);
  return {
    name: 'evaluation',
    columns: [
      {
        table: 'evaluations',
        column: 'student_id',
        kind: 'subject',
        freeText: ['note_ciphertext'],
      },
      { table: 'assignments', column: 'student_id', kind: 'subject', freeText: ['ciphertext'] },
    ],
    anonymise: async (personId) => eraseTexts(personId, Date.now()),
    hardDelete: async (personId) => deleteOf(personId),
  };
}
