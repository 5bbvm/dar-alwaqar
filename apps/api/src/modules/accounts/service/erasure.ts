// The accounts module's erasure participant (D-089). An account holds no subject history of its own,
// so anonymising and hard deleting do the same thing: the login code moves to `retired_login_codes`
// (it can never be issued again and links to nobody), and the account, its roles, its sessions and
// its throttle row are deleted. The participant reads the code first to find the throttle row,
// which is keyed by the code's HMAC.
import { createHmac } from '../../../platform/crypto/digest.ts';
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createAccountsRepository } from '../repository.ts';

export function createAccountsErasure(deps: Pick<AppDeps, 'db' | 'config'>): ErasureParticipant {
  const repo = createAccountsRepository(deps.db);
  const hmac = createHmac(deps.config.authThrottleKey);
  const erase = async (personId: string) => {
    const code = await repo.findLoginCode(personId);
    return repo.eraseAccount(personId, code === null ? null : await hmac(code));
  };
  return {
    name: 'accounts',
    columns: [
      { table: 'accounts', column: 'person_id', kind: 'subject' },
      { table: 'account_roles', column: 'person_id', kind: 'subject' },
      { table: 'sessions', column: 'person_id', kind: 'subject' },
    ],
    anonymise: erase,
    hardDelete: erase,
  };
}
