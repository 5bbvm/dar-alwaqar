// The erasure module's own participant (D-089): a request names a person by opaque ID only, and is
// deleted a day after it finishes, so an erasure changes nothing here.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';

export function createErasureRequestsErasure(): ErasureParticipant {
  const nothing = () => Promise.resolve([]);
  return {
    name: 'erasure',
    columns: [{ table: 'erasure_requests', column: 'person_id', kind: 'reference' }],
    anonymise: nothing,
    hardDelete: nothing,
  };
}
