// Granting and revoking roles (T0.6, D-086). No endpoint or service calls these yet: they exist so the
// rule "a role change deletes the account's sessions" is enforceable before the first caller does.
// They are only statement builders: the caller adds them to its own batch, with an audit entry
// (the first caller registers `account.role_granted` and `account.role_revoked`, ROADMAP).
import type { Role } from '@dar-alwaqar/shared';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createAccountsRepository } from '../repository.ts';

export function createRoleStatements(deps: Pick<AppDeps, 'db'>) {
  const repo = createAccountsRepository(deps.db);
  return {
    /** The role INSERT and the deletion of every session of the account. */
    grant: (personId: string, role: Role) => repo.grantRole(personId, role),
    /** The role DELETE and the deletion of every session; refuses an account's last role. */
    revoke: (personId: string, role: Role) => repo.revokeRole(personId, role),
  };
}
