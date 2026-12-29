// The admins themselves (T1.3c, D-127): adding one, giving a new one another slip, disabling, enabling and
// removing one. Every change needs a recent password, is a notice to every admin, and is one batch whose
// audit entry carries its conditions (D-120). Nobody changes their own membership, and the caller is an active
// admin inside the batch, so an active admin always remains, also when two act on each other at once.
//
// A new admin gets one enrolment code, never the first-enrolment grant that only the maintenance commands
// write (D-098): a password alone never sets up a second factor.
import { requireOwned } from '../../../platform/http/ownership.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { adminSetupOpen, adminsWithOpenSetup, auditEntry } from '../../audit/index.ts';
import { getPersonNames, getPersonSummary, preparePerson } from '../../people/index.ts';
import type { AddAdminRequest, AdminMembers, AdminSetupCode, AdminSlip } from '../model.ts';
import type { AccountStatus, ManagedAccount } from '../repository.ts';
import { byNameThenId } from './admins.ts';
import { change, live, managed, newPassword, type Scope, validPerson } from './changes.ts';
import type { AccountsContext } from './context.ts';
import { issueLoginCode } from './login-code.ts';

/** Another admin, whatever their status; the same 404 for anyone else, the caller included. */
async function peer(
  context: AccountsContext,
  caller: Principal,
  personId: string,
): Promise<ManagedAccount> {
  requireOwned(personId !== caller.personId);
  const account = await managed(context, personId);
  requireOwned(account.roles.includes('admin'));
  return account;
}

/**
 * Creates a person who is an admin, with a temporary password and an enrolment code, both shown once. The
 * browser chose the ID: a repeated request is refused, and a lost answer is replaced by `reissueAdmin`.
 */
export async function addAdmin(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  request: AddAdminRequest,
  now: number = Date.now(),
): Promise<AdminSlip> {
  const { personId } = request;
  const { repo } = context;
  const { fullName, gender } = validPerson(request);
  const refuseRepeat = async (): Promise<void> => {
    if ((await getPersonSummary(context.deps, personId)) !== null) {
      throw new AppError(409, 'already_exists');
    }
  };
  await refuseRepeat();
  const { temporaryPassword, passwordHash, expiresAt } = await newPassword(context, now);
  const grant = await context.secondFactor.grantEnrolment(personId, now);
  const person = preparePerson(context.deps, { id: personId, fullName, gender }, now);
  let loginCode = '';
  await change(context, caller, async () => {
    await refuseRepeat();
    loginCode = await issueLoginCode(repo.isLoginCodeTaken);
    return [
      auditEntry(
        scope,
        {
          action: 'admin.added',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: { person: 'new' },
        },
        {
          subject: repo.newAccountWhile(
            personId,
            loginCode,
            repo.all([person.onlyIf, live(context, caller)]),
          ),
        },
      ),
      person.insert,
      ...repo.createAccount(
        { personId, loginCode, passwordHash, expiresAt, roles: ['admin'] },
        now,
      ),
      ...grant.statements,
    ];
  });
  return {
    personId,
    fullName,
    loginCode,
    temporaryPassword,
    expiresAt,
    enrolmentCode: grant.enrolmentCode,
    enrolmentCodeExpiresAt: grant.expiresAt,
  };
}

/**
 * Makes an existing account an admin. Its owner chose the password already: while a temporary one is still
 * owed, whoever printed the slip could sign in as them. Every session ends, so none becomes an admin's.
 */
export async function promoteToAdmin(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  now: number = Date.now(),
): Promise<AdminSetupCode> {
  const { repo } = context;
  const grant = await context.secondFactor.grantEnrolment(personId, now);
  await change(context, caller, async () => {
    const { roles, status } = await managed(context, personId);
    const ready = repo.all([
      repo.hasStatus(personId, 'active'),
      repo.lacksRole(personId, 'admin'),
      repo.choseOwnPassword(personId),
    ]);
    // The page offers only accounts that are ready, so it showed something that is no longer true.
    if (status !== 'active' || roles.includes('admin') || !(await repo.holds(ready))) {
      throw new AppError(409, 'stale_version');
    }
    return [
      auditEntry(
        scope,
        {
          action: 'admin.added',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: { person: 'existing' },
        },
        { subject: repo.accountWhile(personId, repo.all([ready, live(context, caller)])) },
      ),
      ...repo.grantRole(personId, 'admin'),
      ...grant.statements,
    ];
  });
  return { enrolmentCode: grant.enrolmentCode, enrolmentCodeExpiresAt: grant.expiresAt };
}

/**
 * A new temporary password and a new enrolment code, only for an admin who was added here and never finished
 * enrolling since. This is the one path that sets the password of a present admin, so it must never reach one
 * who did: the audit log decides, because a break-glass and a restore both make an enrolled admin's second-factor
 * state look new.
 */
export async function reissueAdmin(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  now: number = Date.now(),
): Promise<AdminSlip> {
  const { repo } = context;
  const open = repo.all([
    repo.activeWithRole(personId, 'admin'),
    context.secondFactor.notActive(personId),
    adminSetupOpen(personId),
  ]);
  const read = async (): Promise<ManagedAccount> => {
    const account = await peer(context, caller, personId);
    if (!(await repo.holds(open))) throw new AppError(409, 'stale_version');
    return account;
  };
  const { loginCode, version } = await read();
  const person = await getPersonSummary(context.deps, personId);
  const { temporaryPassword, passwordHash, expiresAt } = await newPassword(context, now);
  const codeHmac = await context.hmac(loginCode);
  const grant = await context.secondFactor.grantEnrolment(personId, now);
  await change(context, caller, async () => {
    // Of two at once the second is refused: its slip would replace one that was already handed over.
    if ((await read()).version !== version) throw new AppError(409, 'stale_version');
    return [
      auditEntry(
        scope,
        {
          action: 'admin.reissued',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([open, repo.hasVersion(personId, version), live(context, caller)]),
          ),
        },
      ),
      ...repo.resetPassword(personId, codeHmac, passwordHash, expiresAt, now),
      ...grant.statements,
    ];
  });
  return {
    personId,
    fullName: person?.fullName ?? '',
    loginCode,
    temporaryPassword,
    expiresAt,
    enrolmentCode: grant.enrolmentCode,
    enrolmentCodeExpiresAt: grant.expiresAt,
  };
}

/** Disables or enables another admin. Every session and sign-in step ends; the factors stay. */
export async function setAdminStatus(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  status: AccountStatus,
  now: number = Date.now(),
): Promise<void> {
  const { repo } = context;
  await change(context, caller, async () => {
    const account = await peer(context, caller, personId);
    if (account.status === status) return null;
    return [
      auditEntry(
        scope,
        {
          action: status === 'disabled' ? 'admin.disabled' : 'admin.enabled',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([
              repo.hasStatus(personId, account.status),
              repo.holdsRole(personId, 'admin'),
              live(context, caller),
            ]),
          ),
        },
      ),
      ...repo.setStatus(personId, status, now),
      context.secondFactor.revokeAllPending(personId),
    ];
  });
}

/**
 * Takes the admin role from another admin, with every session and the whole second factor: promoted again,
 * they start with a new code. Someone who is only an admin has no role left to keep, and is disabled instead.
 */
export async function removeAdmin(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  now: number = Date.now(),
): Promise<void> {
  const { repo } = context;
  await change(context, caller, async () => {
    const { roles } = await peer(context, caller, personId);
    if (roles.length < 2) throw new AppError(409, 'last_role');
    return [
      auditEntry(
        scope,
        {
          action: 'admin.removed',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([
              repo.holdsRole(personId, 'admin'),
              repo.holdsSeveralRoles(personId),
              live(context, caller),
            ]),
          ),
        },
      ),
      ...repo.revokeRole(personId, 'admin'),
      ...context.secondFactor.removeAll(personId),
    ];
  });
}

/** Every admin, disabled ones too: a handful in any centre, so the list has no pages. */
export async function listAdminMembers(
  context: AccountsContext,
  callerId: string,
): Promise<AdminMembers> {
  const accounts = await context.repo.accountsWithRole('admin');
  const ids = accounts.map(({ personId }) => personId);
  const [people, active, open] = await Promise.all([
    getPersonNames(context.deps, ids),
    context.secondFactor.activeAmong(ids),
    adminsWithOpenSetup(context.deps, ids),
  ]);
  const names = new Map(people.map(({ id, fullName }) => [id, fullName]));
  const admins = accounts.flatMap(({ personId, status }) => {
    const fullName = names.get(personId);
    if (fullName === undefined) return [];
    const self = personId === callerId;
    const secondFactor = active.has(personId);
    const reissuable = !self && status === 'active' && !secondFactor && open.has(personId);
    return [{ personId, fullName, self, status, secondFactor, reissuable }];
  });
  return { admins: admins.sort(byNameThenId) };
}
