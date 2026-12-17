// What every second-factor route shares (T0.5b): the per-IP limit, the uniform refusals, and the
// mapping of a guard abort to a dead step.
import type { PendingPrincipal } from '../../../platform/http/pending.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import type { MfaFailureReason } from '../../../platform/observability/logger.ts';
import type { BatchStatement } from '../../accounts/index.ts';
import type { GuardColumn } from '../repository.ts';
import type { MfaContext } from './context.ts';

/** Retry-After for the per-IP limit, whose window is one minute (D-025, as login). */
const IP_LIMIT_RETRY_AFTER_SECONDS = 60;

/** One request through a second-factor route. */
export interface MfaRequest {
  readonly scope: RequestScope;
  readonly pending: PendingPrincipal;
  /** The client address for the per-IP limit; null only in local development. */
  readonly ip: string | null;
  readonly now: number;
}

export function logFailure(
  request: Pick<MfaRequest, 'scope'> & { readonly pending: PendingPrincipal | null },
  reason: MfaFailureReason,
  webauthn?: string,
): void {
  request.scope.logger.warn({
    event: 'auth.mfa_failed',
    personId: request.pending?.personId ?? null,
    reason,
    ...(webauthn === undefined ? {} : { webauthn }),
  });
}

/** A wrong code or a failed ceremony: the same answer as a wrong password. The step stays. */
export const wrongFactor = (): AppError => new AppError(401, 'invalid_credentials');

/** The step is gone or no longer valid: the route clears its cookie. */
export const deadStep = (): AppError => new AppError(401, 'unauthenticated');

/**
 * The per-IP limit, on the login limiter's binding and key (D-025): it bounds signature checks and
 * challenge churn on the routes no per-account throttle covers.
 */
export async function enforceIpLimit(context: MfaContext, request: MfaRequest): Promise<void> {
  if (request.ip === null) return;
  if ((await context.deps.loginIpLimiter.limit({ key: request.ip })).success) return;
  logFailure(request, 'ip_limited');
  throw new AppError(429, 'too_many_attempts', { retryAfterSeconds: IP_LIMIT_RETRY_AFTER_SECONDS });
}

/**
 * Runs a guarded batch (design R2). The NOT NULL abort of one of `guards` means the step, the factor
 * or the account changed under this request: a dead step. Any other failure is an error.
 */
export async function commitGuarded(
  context: MfaContext,
  request: MfaRequest,
  statements: readonly BatchStatement[],
  guards: readonly GuardColumn[],
  credentialConflict = false,
): Promise<readonly number[]> {
  const changes = await context.repo.commit(statements, guards, credentialConflict);
  if (changes === 'aborted') {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  if (changes === 'conflict') {
    logFailure(request, 'credential_taken');
    throw wrongFactor();
  }
  return changes;
}

/**
 * The secret's key is no longer in the keyring: our fault, not a wrong code (D-107). The answer is the
 * same whatever was typed, and nothing is charged. A passkey or a recovery code still works.
 */
export function requireTotpKey(context: MfaContext, request: MfaRequest, keyId: string): void {
  if (context.totpKeys.entries.has(keyId)) return;
  request.scope.logger.error({ event: 'auth.mfa_key_unknown', ring: 'totp', keyId });
  throw new AppError(503, 'service_unavailable');
}
