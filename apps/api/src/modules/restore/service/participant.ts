// The restore module's own participant (D-089): a request names people by opaque ID only, and is deleted a
// day after it finishes, so an erasure changes nothing here.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';

export function createAccessRequestsErasure(): ErasureParticipant {
  const nothing = () => Promise.resolve([]);
  return {
    name: 'restore',
    columns: [
      { table: 'access_requests', column: 'person_id', kind: 'reference' },
      { table: 'access_requests', column: 'other_id', kind: 'reference' },
    ],
    anonymise: nothing,
    hardDelete: nothing,
  };
}
