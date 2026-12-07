// Changing the password (D-040, D-074): it needs a re-authentication within the last five minutes,
// so the request itself carries no current password and runs one hash. Every session of the account
// is ended and a fresh one is issued; the forced-change flag is cleared.
import { normalisePassword } from '../../../platform/crypto/password-hasher.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import { getPersonSummary } from '../../people/index.ts';
import type { AccountsContext } from './context.ts';
import { enforceIpLimit } from './ip-limit.ts';
import { checkPassword } from './password-policy.ts';
import { type IssuedSession, issued, lifetimesFor, mintSession } from './sessions.ts';
import { remainingDelay } from './throttle.ts';

export async function changePassword(
  context: AccountsContext,
  scope: RequestScope,
  principal: Principal,
  rawNewPassword: string,
  ip: string | null,
  now: number = Date.now(),
): Promise<IssuedSession> {
  const newPassword = normalisePassword(rawNewPassword);
  if (newPassword === null) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'newPassword', code: 'invalid_format' }],
    });
  }
  const account = await context.repo.findByPersonId(principal.personId);
  if (account === null) throw new AppError(401, 'unauthenticated');
  await enforceIpLimit(context, scope, ip);

  // The account's throttle applies here too (B2): a delayed account hashes nothing. Nothing is
  // charged, because no secret is being guessed.
  const retryAfterSeconds = await remainingDelay(context, account.loginCode, now);
  if (retryAfterSeconds !== null)
    throw new AppError(429, 'too_many_attempts', { retryAfterSeconds });

  const person = await getPersonSummary(context.deps, principal.personId);
  const issues = await checkPassword(
    newPassword,
    { loginCode: account.loginCode, fullName: person?.fullName ?? null },
    context.repo.isBlocked,
  );
  if (issues.length > 0) {
    throw new AppError(422, 'password_rejected', {
      issues: issues.map((code) => ({ path: 'newPassword', code })),
    });
  }

  const passwordHash = await context.hashing.withSlot(() => context.hashing.hash(newPassword));
  // A password change grants a fresh lifetime; the proof of identity it relied on is carried over.
  // An admin session never outlives its second factor, so the row and the cookie say so too.
  const fresh = now + lifetimesFor(principal.roles).absoluteMs;
  const minted = await mintSession(principal.personId, principal.activeRole, principal.roles, {
    now,
    absoluteExpiresAt:
      principal.roles.includes('admin') && principal.mfaAt !== null
        ? Math.min(fresh, principal.mfaAt + lifetimesFor(principal.roles).absoluteMs)
        : fresh,
    reauthAt: principal.reauthAt,
    mfaAt: principal.mfaAt,
  });
  // Every second-factor step of the person ends with the old password (design R4).
  const change = context.repo.changePassword(
    principal.personId,
    principal.sessionKey,
    passwordHash,
    now,
    minted.row,
    [context.secondFactor.revokeAllPending(principal.personId)],
  );
  // One entry records the change and the revocation of every session. It is written only while the
  // new session exists, so a change that did not apply leaves no entry (D-088).
  const audit = auditEntry(
    scope,
    {
      action: 'account.password_changed',
      actorId: principal.personId,
      subjectId: principal.personId,
      occurredAt: now,
      details: { wasForced: account.mustChangePassword },
    },
    { onlyIf: context.repo.sessionExists(minted.row.idHash) },
  );
  // No row inserted means the session was ended or the account disabled meanwhile: nothing applied.
  if (!(await context.repo.commitGuarded([...change.statements, audit], change.guarded))) {
    throw new AppError(401, 'unauthenticated');
  }
  scope.logger.info({
    event: 'auth.session_rotated',
    personId: principal.personId,
    cause: 'password_change',
  });
  return issued(context, minted, { roles: principal.roles, mustChangePassword: false }, now);
}
