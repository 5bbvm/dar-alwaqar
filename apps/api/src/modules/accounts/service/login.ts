// Signing in, and proving the password again inside a session (D-025, D-034, D-075, D-079).
// Order of work, with no hashing before step 4:
//   1. shape checks, 2. the per-IP limit, 3. the hash slot (a busy answer therefore costs the user no
//   attempt), 4. the per-account throttle charge, 5. exactly one Argon2 derive (against a dummy hash
//   for an unknown or disabled account).
// A correct password gives a session, except for an account that holds the admin role: it gets a
// second-factor step through the port instead (T0.5b, design §1.2), never a session.
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import { normalisePassword } from '../../../platform/crypto/password-hasher.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import type { LoginFailureReason } from '../../../platform/observability/logger.ts';
import { DEFAULT_ROLE_ORDER, LIFETIMES } from '../model.ts';
import type { BatchStatement, StoredAccount } from '../repository.ts';
import type { AccountsContext } from './context.ts';
import { enforceIpLimit } from './ip-limit.ts';
import { normaliseLoginCode } from './login-code.ts';
import type { SecondFactor } from './second-factor.ts';
import { type IssuedSession, issued, mintSession, temporaryPasswordExpired } from './sessions.ts';
import { type ChargeOutcome, chargeAttempt, recordFailurePattern } from './throttle.ts';

export interface LoginInput {
  readonly code: string;
  readonly password: string;
  /** The client address for the per-IP limit; null when there is none (local development only). */
  readonly ip: string | null;
  /** The session token the browser presented, if any: it is ended by a new login (S7). */
  readonly presentedToken: string | null;
  /** The `__Host-mfa` token the browser presented, if any: an admin's new step ends it. */
  readonly presentedPendingToken: string | null;
}

/** A second-factor step to hand to the browser: the raw token appears here once. */
export interface PendingIssued {
  readonly stage: 'verify' | 'enroll';
  readonly factors: readonly SecondFactor[];
  readonly token: string;
  readonly maxAgeSeconds: number;
}

/**
 * What a sign-in with a correct password produced. `refused` (no MFA grant), `expired` (a temporary
 * password that ran out) and `retry` (the password, the account or the MFA state changed under the
 * login) carry nothing, but the presented
 * session and step were ended all the same, so the caller clears both cookies before answering with
 * the error.
 */
export type LoginOutcome =
  | { readonly kind: 'session'; readonly session: IssuedSession }
  | { readonly kind: 'pending'; readonly pending: PendingIssued }
  | { readonly kind: 'refused' }
  | { readonly kind: 'expired' }
  | { readonly kind: 'retry' };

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
): Promise<LoginOutcome> {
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

  // The password was right: the throttle is reset and a presented session ends (S7), whatever
  // follows.
  const common = [
    context.repo.resetThrottle(charge.codeHmac, now),
    ...(input.presentedToken === null
      ? []
      : [context.repo.deleteSessionStatement(await sha256Hex(input.presentedToken))]),
    ...context.repo.housekeeping(now),
  ];
  // Told only to someone who knows the password, which opens nothing any more.
  if (temporaryPasswordExpired(account, now)) {
    await context.repo.commit([...common, ...(await endPresentedStep(context, input))]);
    logFailure(scope, 'expired');
    return { kind: 'expired' };
  }
  if (account.roles.includes('admin'))
    return beginSecondFactor(context, scope, input, account, common, now);

  const activeRole = DEFAULT_ROLE_ORDER.find((role) => account.roles.includes(role));
  // Unreachable: an account with no role is unknown to `findByLoginCode`.
  if (activeRole === undefined) throw new Error('An account with no known role signed in.');
  const minted = await mintSession(account.personId, activeRole, account.roles, {
    now,
    absoluteExpiresAt: now + LIFETIMES.standard.absoluteMs,
    reauthAt: now,
    mfaAt: null,
  });
  // A step another account left open in this browser ends too: nothing half-open survives a login.
  const presented = await endPresentedStep(context, input);
  const opened = context.repo.insertSession(
    minted.row,
    context.repo.passwordStillCurrent(account.personId, account.passwordHash),
  );
  // The password or the account changed while the password was being checked: nothing was opened.
  // Signing in again reads the new state (D-114).
  if (!(await context.repo.commitGuarded([...common, ...presented, opened], opened)))
    return { kind: 'retry' };
  scope.logger.info({ event: 'auth.login_succeeded', personId: account.personId });
  return { kind: 'session', session: await issued(context, minted, account, now) };
}

/** Ends the second-factor step the browser presented, if any. */
const endPresentedStep = async (
  context: AccountsContext,
  input: LoginInput,
): Promise<BatchStatement[]> =>
  input.presentedPendingToken === null
    ? []
    : [await context.secondFactor.endPending(input.presentedPendingToken)];

/**
 * An account holding the admin role, whatever its other roles, gets a second-factor step and no
 * session (design §1.2): `verify` with the factors it has, `enroll` only for a maintenance-granted
 * first enrolment, and `mfa_grant_required` with no grant at all.
 */
async function beginSecondFactor(
  context: AccountsContext,
  scope: RequestScope,
  input: LoginInput,
  account: StoredAccount,
  common: readonly BatchStatement[],
  now: number,
): Promise<LoginOutcome> {
  const start = await context.secondFactor.begin({
    personId: account.personId,
    mustChangePassword: account.mustChangePassword,
    presentedPendingToken: input.presentedPendingToken,
    onlyIf: context.repo.passwordStillCurrent(account.personId, account.passwordHash),
    now,
  });
  if (start.kind === 'refused') {
    // The presented step ends too: a refused login leaves nothing half-open.
    await context.repo.commit([...common, ...(await endPresentedStep(context, input))]);
    scope.logger.warn({ event: 'auth.mfa_grant_missing', personId: account.personId });
    return { kind: 'refused' };
  }
  const opened = await context.repo.commitGuarded([...common, ...start.statements], start.guarded);
  // The MFA state, the password or the account changed between the read and the write: nothing was
  // opened. Signing in again reads the new state.
  if (!opened) return { kind: 'retry' };
  scope.logger.info({ event: 'auth.mfa_pending', personId: account.personId, stage: start.stage });
  return {
    kind: 'pending',
    pending: {
      stage: start.stage,
      factors: start.factors,
      token: start.token,
      maxAgeSeconds: start.maxAgeSeconds,
    },
  };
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
    mfaAt: principal.mfaAt,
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
