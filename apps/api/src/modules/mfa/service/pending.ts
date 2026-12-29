// The `PendingResolver` the composition root hands to the platform's pending middleware (T0.5b,
// design §3.3): a live, unexpired pending row of an active account that still holds the admin role.
// Two reads, and only on the second-factor routes, which ask for it.
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import type { PendingResolver } from '../../../platform/http/pending.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { findSignInAccount } from '../../accounts/index.ts';
import { createMfaRepository } from '../repository.ts';

export function createPendingResolver(deps: Pick<AppDeps, 'db'>): PendingResolver {
  const repo = createMfaRepository(deps.db);
  return {
    async resolve(token, now) {
      const pendingKey = await sha256Hex(token);
      const stored = await repo.findPending(pendingKey);
      if (stored === null || now >= stored.expiresAt) return null;
      const account = await findSignInAccount(deps, stored.personId, now);
      if (account === null || !account.roles.includes('admin')) return null;
      return {
        personId: stored.personId,
        purpose: stored.purpose,
        pendingKey,
        expiresAt: stored.expiresAt,
      };
    },
  };
}
