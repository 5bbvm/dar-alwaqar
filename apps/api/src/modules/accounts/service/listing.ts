// What the directory shows of accounts (T1.3a). Reads only, and never a hash or a throttle row.
import type { Role } from '@dar-alwaqar/shared';
import type { AppDeps } from '../../../platform/http/types.ts';
import { createAccountsRepository, type ListedAccount } from '../repository.ts';

/** Everyone holding a role, disabled accounts included. */
export const accountsWithRole = (deps: Pick<AppDeps, 'db'>, role: Role): Promise<ListedAccount[]> =>
  createAccountsRepository(deps.db).accountsWithRole(role);

/** The roles each of these people holds; someone without an account is not in the map. */
export async function rolesOf(
  deps: Pick<AppDeps, 'db'>,
  ids: readonly string[],
): Promise<ReadonlyMap<string, readonly Role[]>> {
  const roles = new Map<string, Role[]>();
  for (const { personId, role } of await createAccountsRepository(deps.db).rolesOf(ids)) {
    roles.set(personId, [...(roles.get(personId) ?? []), role]);
  }
  return roles;
}

export interface AccountView {
  /** Null for an admin's account: nobody hands out an admin's code from the directory. */
  readonly loginCode: string | null;
  readonly status: 'active' | 'disabled';
  readonly awaitingFirstSignIn: boolean;
  readonly roles: readonly Role[];
}

/** One person's account as their page shows it, or null. */
export async function accountView(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
): Promise<AccountView | null> {
  const account = await createAccountsRepository(deps.db).findManaged(personId);
  if (account === null) return null;
  const { loginCode, status, awaitingFirstSignIn, roles } = account;
  return {
    loginCode: roles.includes('admin') ? null : loginCode,
    status,
    awaitingFirstSignIn,
    roles,
  };
}
