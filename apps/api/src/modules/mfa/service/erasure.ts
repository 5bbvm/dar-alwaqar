// The mfa module's erasure participant (D-089). Every MFA row is about the person themself and none
// is subject history, so anonymising and hard deleting do the same thing: delete them all.
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createMfaRepository } from '../repository.ts';

export function createMfaErasure(deps: Pick<AppDeps, 'db'>): ErasureParticipant {
  const repo = createMfaRepository(deps.db);
  const erase = async (personId: string) => repo.eraseAll(personId);
  return {
    name: 'mfa',
    columns: [
      { table: 'mfa_state', column: 'person_id', kind: 'subject' },
      { table: 'mfa_pending', column: 'person_id', kind: 'subject' },
      { table: 'mfa_totp', column: 'person_id', kind: 'subject' },
      { table: 'mfa_passkeys', column: 'person_id', kind: 'subject' },
      { table: 'mfa_codes', column: 'person_id', kind: 'subject' },
    ],
    anonymise: erase,
    hardDelete: erase,
  };
}
