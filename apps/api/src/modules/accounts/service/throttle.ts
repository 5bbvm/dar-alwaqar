// The per-account throttle in front of every password check (D-075, B1, B2). The key is the HMAC of
// the login code, so unknown codes are throttled exactly like real ones and the table holds no code.
import type { RequestScope } from '../../../platform/http/types.ts';
import { auditEntry, noRecentFailurePattern } from '../../audit/index.ts';
import { THROTTLE } from '../model.ts';
import type { AccountsContext } from './context.ts';

export type ChargeOutcome =
  | {
      readonly kind: 'charged';
      readonly codeHmac: string;
      readonly alertRaised: boolean;
      /** The alert window's counters at this charge, for the audit entry. */
      readonly windowFailures: number;
      readonly windowStartedAt: number;
    }
  | { readonly kind: 'delayed'; readonly retryAfterSeconds: number };

const secondsUntil = (until: number, now: number): number =>
  Math.max(1, Math.ceil((until - now) / 1000));

/**
 * Charges one attempt before any hashing. `delayed` means the account is inside its delay: nothing
 * was charged and the caller must not hash. `alertRaised` is true once per window, on the failure
 * that reaches the threshold; the caller logs it only for an account that exists.
 */
export async function chargeAttempt(
  context: AccountsContext,
  loginCode: string,
  now: number,
): Promise<ChargeOutcome> {
  const codeHmac = await context.hmac(loginCode);
  const charge = await context.repo.chargeAttempt(codeHmac, now);
  if (charge === null) {
    const until = await context.repo.delayUntil(codeHmac);
    return { kind: 'delayed', retryAfterSeconds: secondsUntil(until ?? now, now) };
  }
  return {
    kind: 'charged',
    codeHmac,
    alertRaised: charge.alertedAt === now && charge.windowFailures >= THROTTLE.alertThreshold,
    windowFailures: charge.windowFailures,
    windowStartedAt: charge.windowStartedAt,
  };
}

/**
 * Records the failure-pattern alert (D-075, R8): one `account.failure_pattern` entry per person per
 * 24 hours, in the same statement that checks for an earlier one. It records an observed outcome,
 * not a change, so it cannot share the charge's batch (the alert depends on the hash result, which
 * comes after the charge). The `auth.failure_pattern` log line stays as the backstop.
 */
export async function recordFailurePattern(
  context: AccountsContext,
  scope: RequestScope,
  personId: string,
  charge: Extract<ChargeOutcome, { kind: 'charged' }>,
  now: number,
): Promise<void> {
  scope.logger.warn({ event: 'auth.failure_pattern', personId });
  // Built outside the try: an invalid entry is a programming error and must still throw.
  const entry = auditEntry(
    scope,
    {
      action: 'account.failure_pattern',
      actorId: null,
      subjectId: personId,
      occurredAt: now,
      details: { windowFailures: charge.windowFailures, windowStartedAt: charge.windowStartedAt },
    },
    { onlyIf: noRecentFailurePattern(personId, now) },
  );
  try {
    await context.repo.commit([entry]);
  } catch {
    // An observation, not a change: if it cannot be written, the caller's 401 still goes out, so a
    // database fault never turns "wrong password" into a 500 that only existing accounts can produce.
    scope.logger.error({
      event: 'audit.write_failed',
      action: 'account.failure_pattern',
      personId,
    });
  }
}

/** The seconds left on the account's delay, or null when it may try now. Charges nothing. */
export async function remainingDelay(
  context: AccountsContext,
  loginCode: string,
  now: number,
): Promise<number | null> {
  const until = await context.repo.delayUntil(await context.hmac(loginCode));
  return until !== null && until > now ? secondsUntil(until, now) : null;
}
