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
import { type CurrentUser, LIFETIMES, TOUCH_INTERVAL_MS } from '../model.ts';
import {
  type AccountsRepository,
  createAccountsRepository,
  type SessionRow,
} from '../repository.ts';
import type { AccountsContext } from './context.ts';

export interface ResolverOptions {
  /**
   * Whether a session of an account that holds the admin role resolves. False until T0.5b adds MFA:
   * it also covers an admin role granted after the session was created (B5).
   */
  readonly allowAdmin?: boolean;
}

/** The lifetimes that apply to an account's roles: the admin ones as soon as it holds the role. */
export const lifetimesFor = (roles: readonly Role[]) =>
  roles.includes('admin') ? LIFETIMES.admin : LIFETIMES.standard;

/** The `SessionResolver` the composition root hands to the platform's session middleware. */
export function createSessionResolver(
  deps: Pick<AppDeps, 'db'>,
  options: ResolverOptions = {},
): SessionResolver {
  const repo: AccountsRepository = createAccountsRepository(deps.db);
  return {
    async resolve(token, now) {
      const stored = await repo.findSession(await sha256Hex(token));
      if (stored === null || stored.accountStatus !== 'active') return null;
      // The active role must still be held: a revoked role ends the session at once.
      if (!stored.roles.includes(stored.activeRole)) return null;
      const isAdmin = stored.roles.includes('admin');
      if (isAdmin && options.allowAdmin !== true) return null;
      const lifetimes = lifetimesFor(stored.roles);
      // Admin limits apply on top of whatever expiry was stored: the lower one wins.
      const absolute = isAdmin
        ? Math.min(stored.absoluteExpiresAt, stored.createdAt + lifetimes.absoluteMs)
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
    },
  };
}

/** Wraps a minted session with its cookie lifetime and the user it belongs to. */
export async function issued(
  context: AccountsContext,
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
  context: AccountsContext,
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

/** Ends the presented session, if any. Idempotent: the caller always clears the cookie. */
export async function logout(
  context: AccountsContext,
  scope: RequestScope,
  token: string | null,
): Promise<void> {
  const personId = token === null ? null : await context.repo.deleteSession(await sha256Hex(token));
  scope.logger.info({ event: 'auth.logged_out', personId });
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
