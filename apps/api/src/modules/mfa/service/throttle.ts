// The per-account MFA throttle in front of every TOTP and code check (design §3.10, D-091): charged
// before the check, reset by a completed factor, with a failure-pattern audit entry once per 24 hours.
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry, noRecentFailurePattern } from '../../audit/index.ts';
import { MFA_THROTTLE } from '../model.ts';
import type { MfaCharge } from '../repository.ts';
import { deadStep, logFailure, type MfaRequest } from './common.ts';
import type { MfaContext } from './context.ts';

const secondsUntil = (until: number, now: number): number =>
  Math.max(1, Math.ceil((until - now) / 1000));

/**
 * Charges one attempt. A delayed person gets 429 and nothing is checked; a person with no MFA state
 * (a reset raced this request) has a dead step.
 */
export async function chargeAttempt(context: MfaContext, request: MfaRequest): Promise<MfaCharge> {
  const { personId } = request.pending;
  const charge = await context.repo.chargeThrottle(personId, request.now);
  if (charge !== null) return charge;
  const until = await context.repo.throttleDelayUntil(personId);
  if (until === null) {
    logFailure(request, 'step_gone');
    throw deadStep();
  }
  logFailure(request, 'throttled');
  throw new AppError(429, 'too_many_attempts', {
    retryAfterSeconds: secondsUntil(until, request.now),
  });
}

/** Whether this charge is the one that reached the alert threshold in its window. */
export const alertRaised = (charge: MfaCharge, now: number): boolean =>
  charge.alertedAt === now && charge.windowFailures >= MFA_THROTTLE.alertThreshold;

/**
 * Records `mfa.failure_pattern` after a failed check whose charge raised the alert: one entry per
 * person per 24 hours, checked in the same statement. An observation, not a change: if it cannot be
 * written, the 401 still goes out and the log line stays as the backstop (as accounts, D-075).
 */
export async function recordFailurePattern(
  context: MfaContext,
  request: MfaRequest,
  charge: MfaCharge,
  factor: 'totp' | 'code',
): Promise<void> {
  if (!alertRaised(charge, request.now)) return;
  const { personId } = request.pending;
  request.scope.logger.warn({ event: 'auth.mfa_failure_pattern', personId });
  const entry = auditEntry(
    request.scope,
    {
      action: 'mfa.failure_pattern',
      actorId: null,
      subjectId: personId,
      occurredAt: request.now,
      details: {
        factor,
        windowFailures: charge.windowFailures,
        windowStartedAt: charge.windowStartedAt,
      },
    },
    { onlyIf: noRecentFailurePattern(personId, request.now, 'mfa.failure_pattern') },
  );
  try {
    await context.repo.commit([entry]);
  } catch {
    request.scope.logger.error({
      event: 'audit.write_failed',
      action: 'mfa.failure_pattern',
      personId,
    });
  }
}
