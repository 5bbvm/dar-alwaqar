// What a restore gave back, taken away again (T2.0b, D-131). Only the restore module's job calls these, while
// the service is closed. They have no caller, so they are apart from the admins' changes, whose conditions on
// the caller stay required. Each is one batch that starts with its audit entry (D-120), and only ever
// takes access away. The second factors are left: the sign-in reset that follows removes every one.
import type { AppDeps } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import type { ManagedRole } from '../model.ts';
import {
  type AccountsRepository,
  type BatchStatement,
  createAccountsRepository,
  type ManagedAccount,
} from '../repository.ts';
import type { Scope } from './changes.ts';
import type { RoleUse } from './context.ts';

type Deps = Pick<AppDeps, 'db'>;

export type TakenAway = 'done' | 'unchanged' | 'last_admin' | 'in_use' | 'admin_password';

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

type Plan = (account: ManagedAccount) => Promise<readonly BatchStatement[] | TakenAway>;

async function takeAway(
  repo: AccountsRepository,
  personId: string,
  plan: Plan,
): Promise<TakenAway> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    // Nobody: the restored copy is older than the account, or the person was erased again.
    const account = await repo.findManaged(personId);
    if (account === null) return 'unchanged';
    const planned = await plan(account);
    if (typeof planned === 'string') return planned;
    if (await repo.commitUnlessAborted(planned)) return 'done';
  }
  throw new Error('The account changed twice while its access was taken away.');
}

/** Whether taking this account's admin access would leave no active admin. */
const isLastAdmin = async (
  repo: AccountsRepository,
  personId: string,
  { roles, status }: ManagedAccount,
): Promise<boolean> =>
  roles.includes('admin') &&
  status === 'active' &&
  !(await repo.holds(repo.otherActiveAdmin(personId)));

/** The condition for the batch of an admin's change: as `isLastAdmin`, read again inside it. */
const anotherRemains = (repo: AccountsRepository, personId: string): BatchStatement =>
  repo.notTheLastAdmin(personId);

const planDisabling =
  (repo: AccountsRepository, scope: Scope, personId: string, now: number): Plan =>
  async (account) => {
    if (account.status === 'disabled') return 'unchanged';
    if (await isLastAdmin(repo, personId, account)) return 'last_admin';
    const isAdmin = account.roles.includes('admin');
    return [
      auditEntry(
        scope,
        {
          action: isAdmin ? 'admin.disabled' : 'account.disabled',
          actorId: null,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([repo.hasVersion(personId, account.version), anotherRemains(repo, personId)]),
          ),
        },
      ),
      ...repo.setStatus(personId, 'disabled', now),
    ];
  };

export const disableAgain = (
  deps: Deps,
  scope: Scope,
  personId: string,
  now: number,
): Promise<TakenAway> => {
  const repo = createAccountsRepository(deps.db);
  return takeAway(repo, personId, planDisabling(repo, scope, personId, now));
};

/**
 * Takes a role again. Someone whose only role it is now had another one that the restore undid: an
 * account keeps a role, so it is disabled instead.
 */
export async function revokeRoleAgain(
  deps: Deps,
  roleUse: RoleUse,
  scope: Scope,
  { personId, role }: { readonly personId: string; readonly role: 'admin' | ManagedRole },
  now: number,
): Promise<TakenAway> {
  const repo = createAccountsRepository(deps.db);
  const disabling = planDisabling(repo, scope, personId, now);
  return takeAway(repo, personId, async (account) => {
    const { roles } = account;
    if (!roles.includes(role)) return 'unchanged';
    if (roles.length < 2) return disabling(account);
    if (role === 'admin' && (await isLastAdmin(repo, personId, account))) return 'last_admin';
    // The links and sections went first, so this holds unless the log and the copy disagree.
    const unused = role === 'admin' ? null : roleUse(deps).unused(personId, role);
    if (unused !== null && !(await repo.holds(unused))) return 'in_use';
    const entry = { actorId: null, subjectId: personId, occurredAt: now } as const;
    return [
      auditEntry(
        scope,
        role === 'admin'
          ? { ...entry, action: 'admin.removed', details: {} }
          : roles.includes('admin')
            ? { ...entry, action: 'admin.roles_changed', details: { change: 'revoked', role } }
            : { ...entry, action: 'account.role_revoked', details: { role } },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([
              repo.holdsRole(personId, role),
              repo.holdsSeveralRoles(personId),
              unused ?? anotherRemains(repo, personId),
            ]),
          ),
        },
      ),
      ...repo.revokeRole(personId, role),
    ];
  });
}

/**
 * The password in the restored copy was replaced since, perhaps because someone else knew it. It opens
 * nothing any more, and the account is disabled until an admin resets it: enabling it alone is not enough.
 * An active admin keeps it, and is named instead: it opens nothing until they enrol a second factor again,
 * and then they must change it. A disabled one does not: they may lose the admin role before being enabled,
 * and the password would open their account alone.
 */
export async function refusePasswordAgain(
  deps: Deps,
  scope: Scope,
  personId: string,
  now: number,
): Promise<TakenAway> {
  const repo = createAccountsRepository(deps.db);
  return takeAway(repo, personId, async (account) => {
    const { roles, status, version } = account;
    const isAdmin = roles.includes('admin');
    if (isAdmin && status === 'active') return 'admin_password';
    const refused = await repo.holds(repo.passwordRefused(personId, now));
    if (refused && status === 'disabled') return 'unchanged';
    const entry = { actorId: null, subjectId: personId, occurredAt: now, details: {} } as const;
    const subject = repo.accountWhile(
      personId,
      // The version holds the status too, so a disabled admin is still disabled.
      repo.all([
        repo.hasVersion(personId, version),
        ...(isAdmin ? [] : [repo.lacksRole(personId, 'admin')]),
      ]),
    );
    return [
      auditEntry(scope, { ...entry, action: 'account.password_reset' }, { subject }),
      ...(status === 'disabled'
        ? []
        : [auditEntry(scope, { ...entry, action: 'account.disabled' })]),
      repo.refusePassword(personId, now),
      ...repo.setStatus(personId, 'disabled', now),
    ];
  });
}
