// Sessions: resolving a cookie to a principal (the `SessionResolver` port implementation), issuing,
// rotating and ending sessions, and the current-user view (D-005, D-040, D-080).
import type { Role } from '@dar-alwaqar/shared';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { randomToken } from '../../../platform/crypto/tokens.ts';
import type { Principal, SessionResolver } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import { getPersonSummary } from '../../people/index.ts';
import { type CurrentUser, DEFAULT_ROLE_ORDER, LIFETIMES, TOUCH_INTERVAL_MS } from '../model.ts';
import {
  type AccountsRepository,
  type BatchStatement,
  createAccountsRepository,
  type SessionRow,
} from '../repository.ts';
import type { AccountsContext } from './context.ts';

/** The lifetimes that apply to an account's roles: the admin ones as soon as it holds the role. */
export const lifetimesFor = (roles: readonly Role[]) =>
  roles.includes('admin') ? LIFETIMES.admin : LIFETIMES.standard;

/**
 * Whether the account still has a temporary password that ran out (T1.3a). Once the owner has chosen a
 * password the date means nothing, so a stale one can never lock anybody out.
 */
export const temporaryPasswordExpired = (
  account: {
    readonly mustChangePassword: boolean;
    readonly temporaryPasswordExpiresAt: number | null;
  },
  now: number,
): boolean =>
  account.mustChangePassword &&
  account.temporaryPasswordExpiresAt !== null &&
  now >= account.temporaryPasswordExpiresAt;

/**
 * The `SessionResolver` the composition root hands to the platform's session middleware. A session
 * of an account that holds the admin role resolves only once its second factor was completed
 * (`mfa_at` set, T0.5b), whatever created it: that also covers an admin role granted after the
 * session was created (B5). Its absolute life then runs from the second factor, not the rotation.
 */
export function createSessionResolver(deps: Pick<AppDeps, 'db'>): SessionResolver {
  const repo: AccountsRepository = createAccountsRepository(deps.db);
  return {
    async resolve(token, now) {
      const stored = await repo.findSession(await sha256Hex(token));
      if (stored === null || stored.accountStatus !== 'active') return null;
      // A session a temporary password opened does not outlive it, so it cannot change it either.
      if (temporaryPasswordExpired(stored, now)) return null;
      // The active role must still be held: a revoked role ends the session at once.
      if (!stored.roles.includes(stored.activeRole)) return null;
      const isAdmin = stored.roles.includes('admin');
      if (isAdmin && stored.mfaAt === null) return null;
      const lifetimes = lifetimesFor(stored.roles);
      // Admin limits apply on top of whatever expiry was stored: the lower one wins. Every rotation
      // copies `mfa_at`, so rotating never extends an admin session.
      const absolute =
        isAdmin && stored.mfaAt !== null
          ? Math.min(stored.absoluteExpiresAt, stored.mfaAt + lifetimes.absoluteMs)
          : stored.absoluteExpiresAt;
      const idle = isAdmin
        ? Math.min(stored.idleExpiresAt, stored.lastSeenAt + lifetimes.idleMs)
        : stored.idleExpiresAt;
      if (now >= absolute || now >= idle) return null;
      if (now - stored.lastSeenAt > TOUCH_INTERVAL_MS) {
        // The single platform-owned write a GET may cause (B4).
        await repo.touchSession(stored.idHash, now, Math.min(now + lifetimes.idleMs, absolute));
      }
      return {
        personId: stored.personId,
        activeRole: stored.activeRole,
        roles: stored.roles,
        mustChangePassword: stored.mustChangePassword,
        sessionKey: stored.idHash,
        absoluteExpiresAt: absolute,
        reauthAt: stored.reauthAt,
        mfaAt: stored.mfaAt,
      };
    },
  };
}

/** A session to hand to the browser: the raw token appears here once and is never stored. */
export interface IssuedSession {
  readonly token: string;
  readonly maxAgeSeconds: number;
  readonly user: CurrentUser;
}

export interface NewSession {
  readonly row: SessionRow;
  readonly token: string;
}

/** A new session row; the absolute expiry is carried over or freshly granted by the caller. */
export async function mintSession(
  personId: string,
  activeRole: Role,
  roles: readonly Role[],
  times: {
    readonly now: number;
    readonly absoluteExpiresAt: number;
    readonly reauthAt: number | null;
    /** When the second factor was completed; rotations carry it over (T0.5b). */
    readonly mfaAt: number | null;
  },
): Promise<NewSession> {
  const token = randomToken();
  const { idleMs } = lifetimesFor(roles);
  return {
    token,
    row: {
      idHash: await sha256Hex(token),
      personId,
      activeRole,
      createdAt: times.now,
      lastSeenAt: times.now,
      idleExpiresAt: Math.min(times.now + idleMs, times.absoluteExpiresAt),
      absoluteExpiresAt: times.absoluteExpiresAt,
      reauthAt: times.reauthAt,
      mfaAt: times.mfaAt,
    },
  };
}

/** Wraps a minted session with its cookie lifetime and the user it belongs to. */
export async function issued(
  context: { readonly deps: Pick<AppDeps, 'db'> },
  minted: NewSession,
  account: { readonly roles: readonly Role[]; readonly mustChangePassword: boolean },
  now: number,
): Promise<IssuedSession> {
  return {
    token: minted.token,
    maxAgeSeconds: Math.max(0, Math.floor((minted.row.absoluteExpiresAt - now) / 1000)),
    user: await currentUser(context, {
      personId: minted.row.personId,
      activeRole: minted.row.activeRole,
      roles: account.roles,
      mustChangePassword: account.mustChangePassword,
    }),
  };
}

/** The signed-in user's view. The name comes from the people module (S8). */
export async function currentUser(
  context: { readonly deps: Pick<AppDeps, 'db'> },
  who: Pick<Principal, 'personId' | 'activeRole' | 'roles' | 'mustChangePassword'>,
): Promise<CurrentUser> {
  const person = await getPersonSummary(context.deps, who.personId);
  return {
    personId: who.personId,
    fullName: person?.fullName ?? null,
    gender: person?.gender ?? null,
    activeRole: who.activeRole,
    roles: [...who.roles],
    mustChangePassword: who.mustChangePassword,
  };
}

/**
 * Ends the presented session and the presented second-factor step, if any. Idempotent: the caller
 * always clears both cookies.
 */
export async function logout(
  context: AccountsContext,
  scope: RequestScope,
  token: string | null,
  pendingToken: string | null,
): Promise<void> {
  const personId = token === null ? null : await context.repo.deleteSession(await sha256Hex(token));
  if (pendingToken !== null) {
    await context.repo.commit([await context.secondFactor.endPending(pendingToken)]);
  }
  scope.logger.info({ event: 'auth.logged_out', personId });
}

/**
 * The active account a person signs in with, without its secrets; null when there is none, or when its
 * temporary password ran out: a second-factor step ends with it too.
 */
export interface SignInAccount {
  readonly personId: string;
  readonly roles: readonly Role[];
  readonly mustChangePassword: boolean;
}

export async function findSignInAccount(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
  now: number,
): Promise<SignInAccount | null> {
  const account = await createAccountsRepository(deps.db).findByPersonId(personId);
  return account === null || temporaryPasswordExpired(account, now)
    ? null
    : {
        personId: account.personId,
        roles: account.roles,
        mustChangePassword: account.mustChangePassword,
      };
}

/** Switches the active role to another the account holds, rotating the token (S6). */
export async function switchRole(
  context: AccountsContext,
  scope: RequestScope,
  principal: Principal,
  role: Role,
  now: number = Date.now(),
): Promise<IssuedSession> {
  if (!principal.roles.includes(role)) throw new AppError(403, 'forbidden');
  const minted = await mintSession(principal.personId, role, principal.roles, {
    now,
    absoluteExpiresAt: principal.absoluteExpiresAt,
    reauthAt: principal.reauthAt,
    mfaAt: principal.mfaAt,
  });
  const rotation = context.repo.rotateSession(principal.sessionKey, minted.row, role);
  // Written only while the new session exists, so a concurrent logout leaves no entry (D-088).
  const audit = auditEntry(
    scope,
    {
      action: 'session.role_switched',
      actorId: principal.personId,
      subjectId: principal.personId,
      occurredAt: now,
      details: { from: principal.activeRole, to: role },
    },
    { onlyIf: context.repo.sessionExists(minted.row.idHash) },
  );
  // No row inserted means the session or the role vanished meanwhile (logout, disable, revoke).
  if (!(await context.repo.commitGuarded([...rotation.statements, audit], rotation.guarded))) {
    throw new AppError(401, 'unauthenticated');
  }
  scope.logger.info({
    event: 'auth.session_rotated',
    personId: principal.personId,
    cause: 'role_switch',
  });
  return issued(context, minted, principal, now);
}

/**
 * The session a completed second factor opens (T0.5b, design R2), prepared for the mfa module's own
 * batch: accounts still writes every `sessions` row. Admin lifetimes from now, `mfa_at` and
 * `reauth_at` now (the first-login password change may follow at once, design §1.5 step 6).
 */
export interface SecondFactorSession {
  /**
   * The INSERT, with the person taken from `personFrom` (a parenthesised scalar subselect). Without
   * `onlyIf`, a NULL person aborts the batch; with it, nothing is inserted while it is false.
   */
  insert(personFrom: BatchStatement, onlyIf?: BatchStatement): BatchStatement;
  /** A condition: the new session row exists. */
  readonly exists: BatchStatement;
  /** After the batch committed with the row in it: the cookie's token and life, and the user. */
  issue(): Promise<IssuedSession>;
}

/** Prepares that session for an active account holding the admin role; null for any other. */
export async function prepareSecondFactorSession(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
  now: number,
): Promise<SecondFactorSession | null> {
  const repo = createAccountsRepository(deps.db);
  const account = await repo.findByPersonId(personId);
  if (account === null || !account.roles.includes('admin')) return null;
  const activeRole = DEFAULT_ROLE_ORDER.find((role) => account.roles.includes(role)) ?? 'admin';
  const minted = await mintSession(personId, activeRole, account.roles, {
    now,
    absoluteExpiresAt: now + LIFETIMES.admin.absoluteMs,
    reauthAt: now,
    mfaAt: now,
  });
  const { personId: _person, ...row } = minted.row;
  return {
    insert: (personFrom, onlyIf) => repo.insertSessionFrom(row, personFrom, onlyIf),
    exists: repo.sessionExists(minted.row.idHash),
    issue: () => issued({ deps }, minted, account, now),
  };
}

/**
 * The guard subselect of a peer reset (T0.5b): the target while it is an active admin other than the
 * caller, the caller is still an active admin, and the caller's session still exists; NULL otherwise,
 * which aborts the batch.
 */
export function activeAdminPeerSubject(
  deps: Pick<AppDeps, 'db'>,
  targetId: string,
  caller: { readonly personId: string; readonly sessionKey: string },
): BatchStatement {
  return createAccountsRepository(deps.db).activeAdminPeer(
    targetId,
    caller.personId,
    caller.sessionKey,
  );
}

type LiveCaller = { readonly personId: string; readonly sessionKey: string };

/**
 * The condition every write carries (Phase 1, T2.2): the caller's account is still active with this role, and
 * the session they act with still exists.
 */
export function liveAs(deps: Pick<AppDeps, 'db'>, caller: LiveCaller, role: Role): BatchStatement {
  return createAccountsRepository(deps.db).liveAs(caller.personId, caller.sessionKey, role);
}

export const liveAdmin = (deps: Pick<AppDeps, 'db'>, caller: LiveCaller): BatchStatement =>
  liveAs(deps, caller, 'admin');

/** A condition for another module's batch: the person's account is active and holds the role (T1.3b). */
export function activeWithRole(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
  role: Role,
): BatchStatement {
  return createAccountsRepository(deps.db).activeWithRole(personId, role);
}

/** For another module's batch: a SELECT of everyone with an active account that holds this role (T3.1). */
export const accountsAbleTo = (deps: Pick<AppDeps, 'db'>, role: Role): BatchStatement =>
  createAccountsRepository(deps.db).accountsAbleTo(role);

/** Ends every session of the person, for the mfa module's recovery batch (T0.5b). */
export function endAllSessionsStatement(
  deps: Pick<AppDeps, 'db'>,
  personId: string,
): BatchStatement {
  return createAccountsRepository(deps.db).endAllSessions(personId);
}
