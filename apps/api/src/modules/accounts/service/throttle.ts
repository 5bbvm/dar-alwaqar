// The per-account throttle in front of every password check (D-075, B1, B2). The key is the HMAC of
// the login code, so unknown codes are throttled exactly like real ones and the table holds no code.
import { THROTTLE } from '../model.ts';
import type { AccountsContext } from './context.ts';

export type ChargeOutcome =
  | { readonly kind: 'charged'; readonly codeHmac: string; readonly alertRaised: boolean }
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
  };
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
