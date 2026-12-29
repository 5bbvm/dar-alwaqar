// Managing people and accounts (T1.3a, D-119): every change is one batch that starts with its audit
// entry, and the entry's subject carries every condition of the change (D-120): the caller is still an
// admin with a live session, and the target is still what the caller was shown. A condition that no
// longer holds rolls everything back; the state is then read again, once, and answered as it is now.
//
// An account that holds the admin role is not managed here: its password and its status are out of
// reach (404, as for nobody), and a change of its name or its other roles is shown to every admin.
import { randomTemporaryPassword } from '../../../platform/crypto/tokens.ts';
import { requireRecentReauth } from '../../../platform/http/auth.ts';
import { requireOwned } from '../../../platform/http/ownership.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import {
  findEditablePerson,
  getPersonSummary,
  NewPersonSchema,
  preparePerson,
  preparePersonUpdate,
} from '../../people/index.ts';
import {
  type AccountSlip,
  type CreateAccountRequest,
  type ManagedRole,
  type PersonDetails,
  REAUTH_WINDOW_MS,
  TEMPORARY_PASSWORD_MS,
  type UpdatePersonRequest,
} from '../model.ts';
import type { AccountStatus, BatchStatement, ManagedAccount } from '../repository.ts';
import type { AccountsContext } from './context.ts';
import { issueLoginCode } from './login-code.ts';

type Scope = Pick<RequestScope, 'trace'>;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

const live = (context: AccountsContext, caller: Principal): BatchStatement =>
  context.repo.liveAdmin(caller.personId, caller.sessionKey);

/** The name and gender in their stored form, by the people module's one rule. */
function validPerson(input: { readonly fullName: string; readonly gender: 'male' | 'female' }) {
  const person = NewPersonSchema.safeParse(input);
  if (person.success) return person.data;
  throw new AppError(422, 'validation_failed', {
    issues: [{ path: 'fullName', code: 'invalid_format' }],
  });
}

/**
 * Runs what `plan` makes of the current state. `plan` throws a refusal, returns null when there is
 * nothing to change, or returns the batch. An aborted batch means the state moved: the caller's own
 * session is checked, then the state is read again.
 */
async function change(
  context: AccountsContext,
  caller: Principal,
  plan: () => Promise<readonly BatchStatement[] | null>,
): Promise<void> {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan();
    if (statements === null || (await context.repo.commitUnlessAborted(statements))) return;
    if (!(await context.repo.holds(live(context, caller)))) {
      throw new AppError(401, 'unauthenticated');
    }
  }
  throw new AppError(409, 'stale_version');
}

/** The account, or a 404. */
async function managed(context: AccountsContext, personId: string): Promise<ManagedAccount> {
  const account = await context.repo.findManaged(personId);
  if (account === null) throw new AppError(404, 'not_found');
  return account;
}

/** The account while it does not hold the admin role; the same 404 otherwise. */
async function managedMember(context: AccountsContext, personId: string): Promise<ManagedAccount> {
  const account = await managed(context, personId);
  requireOwned(!account.roles.includes('admin'));
  return account;
}

async function newPassword(context: AccountsContext, now: number) {
  const temporaryPassword = randomTemporaryPassword();
  return {
    temporaryPassword,
    passwordHash: await context.hashing.withSlot(() => context.hashing.hash(temporaryPassword)),
    expiresAt: now + TEMPORARY_PASSWORD_MS,
  };
}

/**
 * Creates a person with an account and a temporary password, shown once. The browser chose the ID, so a
 * repeated request finds the person and is refused, before any hashing and again inside the batch.
 */
export async function createAccount(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  request: CreateAccountRequest,
  now: number = Date.now(),
): Promise<AccountSlip> {
  const { personId, roles } = request;
  const { fullName, gender } = validPerson(request);
  const refuseRepeat = async (): Promise<void> => {
    if ((await getPersonSummary(context.deps, personId)) !== null) {
      throw new AppError(409, 'already_exists');
    }
  };
  await refuseRepeat();
  const { temporaryPassword, passwordHash, expiresAt } = await newPassword(context, now);
  const person = preparePerson(context.deps, { id: personId, fullName, gender }, now);
  let loginCode = '';
  await change(context, caller, async () => {
    await refuseRepeat();
    loginCode = await issueLoginCode(context.repo.isLoginCodeTaken);
    return [
      auditEntry(
        scope,
        {
          action: 'account.created',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: { roles, mustChangePassword: true },
        },
        {
          subject: context.repo.newAccountWhile(
            personId,
            loginCode,
            context.repo.all([person.onlyIf, live(context, caller)]),
          ),
        },
      ),
      person.insert,
      ...context.repo.createAccount({ personId, loginCode, passwordHash, expiresAt, roles }, now),
    ];
  });
  return { personId, fullName, loginCode, temporaryPassword, expiresAt };
}

/**
 * Issues a new temporary password, shown once. The old one stops and every session ends. Of two resets at
 * once the second is refused (409): its slip would replace one that was already handed over.
 */
export async function resetPassword(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  now: number = Date.now(),
): Promise<AccountSlip> {
  const { loginCode, version } = await managedMember(context, personId);
  const person = await getPersonSummary(context.deps, personId);
  const { temporaryPassword, passwordHash, expiresAt } = await newPassword(context, now);
  const codeHmac = await context.hmac(loginCode);
  await change(context, caller, async () => {
    const current = await managedMember(context, personId);
    if (current.version !== version) throw new AppError(409, 'stale_version');
    return [
      auditEntry(
        scope,
        {
          action: 'account.password_reset',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: context.repo.accountWhile(
            personId,
            context.repo.all([
              context.repo.lacksRole(personId, 'admin'),
              context.repo.hasVersion(personId, version),
              live(context, caller),
            ]),
          ),
        },
      ),
      ...context.repo.resetPassword(personId, codeHmac, passwordHash, expiresAt, now),
    ];
  });
  return { personId, fullName: person?.fullName ?? '', loginCode, temporaryPassword, expiresAt };
}

/** Disables or enables an account. Every session ends; repeating it changes nothing. */
export async function setAccountStatus(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  status: AccountStatus,
  now: number = Date.now(),
): Promise<void> {
  await change(context, caller, async () => {
    const account = await managedMember(context, personId);
    if (account.status === status) return null;
    return [
      auditEntry(
        scope,
        {
          action: status === 'disabled' ? 'account.disabled' : 'account.enabled',
          actorId: caller.personId,
          subjectId: personId,
          occurredAt: now,
          details: {},
        },
        {
          subject: context.repo.accountWhile(
            personId,
            context.repo.all([
              context.repo.hasStatus(personId, account.status),
              context.repo.lacksRole(personId, 'admin'),
              live(context, caller),
            ]),
          ),
        },
      ),
      ...context.repo.setStatus(personId, status, now),
    ];
  });
}

/**
 * Adds or removes a role; the last one stays, and so does one still in use (a parent's, while linked to
 * a child). Every session of the account ends, the caller's own too
 * when it is their account. Repeating it changes nothing.
 */
export async function setAccountRole(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  target: { readonly personId: string; readonly role: ManagedRole },
  grant: boolean,
  now: number = Date.now(),
): Promise<void> {
  const { personId, role } = target;
  const { repo } = context;
  await change(context, caller, async () => {
    const { roles } = await managed(context, personId);
    if (roles.includes(role) === grant) return null;
    if (!grant && roles.length < 2) throw new AppError(409, 'last_role');
    const unused = context.roleUse.unused(personId, role);
    if (!grant && !(await repo.holds(unused))) throw new AppError(409, 'role_in_use');
    const isAdmin = roles.includes('admin');
    const entry = { actorId: caller.personId, subjectId: personId, occurredAt: now } as const;
    return [
      auditEntry(
        scope,
        isAdmin
          ? {
              ...entry,
              action: 'admin.roles_changed',
              details: { change: grant ? 'granted' : 'revoked', role },
            }
          : {
              ...entry,
              action: grant ? 'account.role_granted' : 'account.role_revoked',
              details: { role },
            },
        {
          subject: repo.accountWhile(
            personId,
            repo.all([
              isAdmin ? repo.holdsRole(personId, 'admin') : repo.lacksRole(personId, 'admin'),
              ...(grant
                ? [repo.lacksRole(personId, role)]
                : [repo.holdsRole(personId, role), repo.holdsSeveralRoles(personId), unused]),
              live(context, caller),
            ]),
          ),
        },
      ),
      ...(grant ? repo.grantRole(personId, role) : repo.revokeRole(personId, role)),
    ];
  });
}

/**
 * Corrects a person's name or gender, from the version the admin saw. Anyone's name; an admin's gender
 * is not corrected here, and an admin's new name needs a recent password and is shown to every admin.
 */
export async function updatePerson(
  context: AccountsContext,
  scope: Scope,
  caller: Principal,
  personId: string,
  request: UpdatePersonRequest,
  now: number = Date.now(),
): Promise<PersonDetails> {
  const { version } = request;
  const next = validPerson(request);
  const { repo } = context;
  let saved: PersonDetails = { ...next, version: version + 1 };
  await change(context, caller, async () => {
    const stored = await findEditablePerson(context.deps, personId);
    if (stored === null) throw new AppError(404, 'not_found');
    if (stored.version !== version) throw new AppError(409, 'stale_version');
    const fields = (['fullName', 'gender'] as const).filter(
      (field) => stored[field] !== next[field],
    );
    if (fields.length === 0) {
      saved = stored;
      return null;
    }
    const isAdmin = (await repo.findManaged(personId))?.roles.includes('admin') === true;
    if (isAdmin) {
      if (fields.includes('gender')) throw new AppError(403, 'forbidden');
      requireRecentReauth(caller, REAUTH_WINDOW_MS, now);
    }
    const { subject, update } = preparePersonUpdate(
      context.deps,
      { id: personId, ...next, version },
      repo.all([
        isAdmin ? repo.holdsRole(personId, 'admin') : repo.lacksRole(personId, 'admin'),
        live(context, caller),
      ]),
      now,
    );
    const entry = { actorId: caller.personId, subjectId: personId, occurredAt: now } as const;
    return [
      auditEntry(
        scope,
        isAdmin
          ? { ...entry, action: 'admin.renamed', details: {} }
          : { ...entry, action: 'person.updated', details: { fields } },
        { subject },
      ),
      update,
    ];
  });
  return saved;
}
