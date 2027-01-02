// The phones' erasure participant (D-089): both modes delete every address of the person, and what waits for it.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createPushRepository } from '../repository.ts';

export function createPushErasure(deps: Pick<AppDeps, 'db'>): ErasureParticipant {
  const { removeAllOf } = createPushRepository(deps.db);
  return {
    name: 'push',
    columns: [{ table: 'push_subscriptions', column: 'person_id', kind: 'subject' }],
    anonymise: async (personId) => [removeAllOf(personId)],
    hardDelete: async (personId) => [removeAllOf(personId)],
  };
}
