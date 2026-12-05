// Signing in, and proving the password again inside a session (D-025, D-034, D-075, D-079).
// Order of work, with no hashing before step 4:
//   1. shape checks, 2. the per-IP limit, 3. the hash slot (a busy answer therefore costs the user no
//   attempt), 4. the per-account throttle charge, 5. exactly one Argon2 derive (against a dummy hash
//   for an unknown or disabled account).
import type { Role } from '@dar-alwaqar/shared';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { normalisePassword } from '../../../platform/crypto/password-hasher.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import type { LoginFailureReason } from '../../../platform/observability/logger.ts';
import { DEFAULT_ROLE_ORDER, LIFETIMES } from '../model.ts';
import type { StoredAccount } from '../repository.ts';
import type { AccountsContext } from './context.ts';
import { enforceIpLimit } from './ip-limit.ts';
import { normaliseLoginCode } from './login-code.ts';
import { type IssuedSession, issued, mintSession } from './sessions.ts';
import { type ChargeOutcome, chargeAttempt, recordFailurePattern } from './throttle.ts';

export interface LoginInput {
  readonly code: string;
  readonly password: string;
  /** The client address for the per-IP limit; null when there is none (local development only). */
  readonly ip: string | null;
  /** The session token the browser presented, if any: it is ended by a new login (S7). */
  readonly presentedToken: string | null;
}

const invalidFormat = (path: 'code' | 'password' | 'newPassword'): AppError =>
  new AppError(422, 'validation_failed', { issues: [{ path, code: 'invalid_format' }] });

function logFailure(scope: RequestScope, reason: LoginFailureReason): void {
  scope.logger.warn({ event: 'auth.login_failed', reason });
}

type Attempt =
  | { readonly kind: 'delayed'; readonly retryAfterSeconds: number }
  | {
      readonly kind: 'checked';
      readonly charge: Charged;
      readonly account: StoredAccount | null;
      readonly matched: boolean;
    };

type Charged = Extract<ChargeOutcome, { kind: 'charged' }>;

/** Runs the work inside a slot; a refused slot is logged as `busy` and rethrown as 503. */
async function inSlot<T>(
  context: AccountsContext,
  scope: RequestScope,
  work: () => Promise<T>,
): Promise<T> {
  try {
    return await context.hashing.withSlot(work);
  } catch (error) {
    if (error instanceof AppError && error.code === 'service_busy') logFailure(scope, 'busy');
    throw error;
  }
}

export async function login(
  context: AccountsContext,
  scope: RequestScope,
  input: LoginInput,
  now: number = Date.now(),
): Promise<IssuedSession> {
  const code = normaliseLoginCode(input.code);
  const password = normalisePassword(input.password);
  if (code === null || password === null) {
    logFailure(scope, 'malformed');
    throw invalidFormat(code === null ? 'code' : 'password');
  }

  await enforceIpLimit(context, scope, input.ip);

  const attempt = await inSlot(context, scope, async (): Promise<Attempt> => {
    const charge = await chargeAttempt(context, code, now);
    if (charge.kind === 'delayed') return charge;
    const found = await context.repo.findByLoginCode(code);
    return {
      kind: 'checked',
      charge,
      account: found,
      matched: await context.hashing.verify(found?.passwordHash ?? null, password),
    };
  });
  if (attempt.kind === 'delayed') {
    logFailure(scope, 'throttled');
    throw new AppError(429, 'too_many_attempts', { retryAfterSeconds: attempt.retryAfterSeconds });
  }
  const { account, matched, charge } = attempt;
  if (account === null || !matched) {
    logFailure(scope, account === null ? 'unknown_account' : 'bad_password');
    if (account !== null && charge.alertRaised) {
      await recordFailurePattern(context, scope, account.personId, charge, now);
    }
    throw new AppError(401, 'invalid_credentials');
  }

  const resetThrottle = context.repo.resetThrottle(charge.codeHmac, now);
  // An account holding the admin role cannot sign in until T0.5b adds MFA, whatever its other
  // roles (D-079). The password was right, so the throttle is reset, but no session is created.
  const activeRole: Role | undefined = account.roles.includes('admin')
    ? undefined
    : DEFAULT_ROLE_ORDER.find((role) => account.roles.includes(role));
  if (activeRole === undefined) {
    await context.repo.commit([resetThrottle]);
    logFailure(scope, 'admin_refused');
    throw new AppError(403, 'admin_login_unavailable');
  }

  const minted = await mintSession(account.personId, activeRole, account.roles, {
    now,
    absoluteExpiresAt: now + LIFETIMES.standard.absoluteMs,
    reauthAt: now,
  });
  await context.repo.commit([
    resetThrottle,
    ...(input.presentedToken === null
      ? []
      : [context.repo.deleteSessionStatement(await sha256Hex(input.presentedToken))]),
    ...context.repo.housekeeping(now),
    context.repo.insertSession(minted.row),
  ]);
  scope.logger.info({ event: 'auth.login_succeeded', personId: account.personId });
  return issued(context, minted, account, now);
}

/**
 * Proves the password again inside a session (D-040). It goes through the same throttle row and the
 * same hash slots as login (B2), and on success rotates the token with `reauth_at` set (S6).
 */
export async function reauthenticate(
  context: AccountsContext,
  scope: RequestScope,
  principal: Principal,
  rawPassword: string,
  ip: string | null,
  now: number = Date.now(),
): Promise<IssuedSession> {
  const password = normalisePassword(rawPassword);
  if (password === null) throw invalidFormat('password');
  const account = await context.repo.findByPersonId(principal.personId);
  if (account === null) throw new AppError(401, 'unauthenticated');
  await enforceIpLimit(context, scope, ip);

  const attempt = await inSlot(context, scope, async () => {
    const charge = await chargeAttempt(context, account.loginCode, now);
    if (charge.kind === 'delayed') return charge;
    return {
      kind: 'checked' as const,
      charge,
      matched: await context.hashing.verify(account.passwordHash, password),
    };
  });
  if (attempt.kind === 'delayed') {
    logFailure(scope, 'throttled');
    throw new AppError(429, 'too_many_attempts', { retryAfterSeconds: attempt.retryAfterSeconds });
  }
  const { charge, matched } = attempt;
  if (!matched) {
    logFailure(scope, 'bad_password');
    if (charge.alertRaised) {
      await recordFailurePattern(context, scope, account.personId, charge, now);
    }
    throw new AppError(401, 'invalid_credentials');
  }

  const minted = await mintSession(principal.personId, principal.activeRole, principal.roles, {
    now,
    absoluteExpiresAt: principal.absoluteExpiresAt,
    reauthAt: now,
  });
  const rotation = context.repo.rotateSession(principal.sessionKey, minted.row);
  const rotated = await context.repo.commitGuarded(
    [context.repo.resetThrottle(charge.codeHmac, now), ...rotation.statements],
    rotation.guarded,
  );
  // The session ended while the password was being checked (logout or disable): nothing to rotate.
  if (!rotated) throw new AppError(401, 'unauthenticated');
  scope.logger.info({
    event: 'auth.session_rotated',
    personId: principal.personId,
    cause: 'reauth',
  });
  return issued(context, minted, principal, now);
}
