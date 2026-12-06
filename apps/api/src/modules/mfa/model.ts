// The mfa module's policy constants (T0.5b, D-039, D-091). All the numbers that shape the second
// factor live here, so a change is one reviewed diff.
const MINUTE = 60_000;

/** How long a second-factor step lives: absolute, never extended (design §1.1, R10 Q3). */
export const PENDING_LIFETIME_MS = {
  verify: 10 * MINUTE,
  enroll: 15 * MINUTE,
} as const;

/** Live pending steps per person; opening one more deletes the oldest (design §1.1). */
export const MAX_PENDING_PER_PERSON = 3;

/** At most this many expired pending rows are deleted per write batch (as accounts, S9). */
export const PENDING_HOUSEKEEPING_LIMIT = 50;

/**
 * The phases of `mfa_state` (design R1, R5 S1). `awaiting_first_enrolment` is written only by the
 * maintenance commands; `sql-scan.node.test.ts` fails if any other API source names it.
 */
export const MFA_PHASES = ['active', 'recovering', 'awaiting_first_enrolment'] as const;
export type MfaPhase = (typeof MFA_PHASES)[number];

/**
 * The phases API code may write. Every write of `mfa_state` names one of these as a quoted literal,
 * never a bound value, which `sql-scan.node.test.ts` enforces.
 */
export type WritablePhase = Exclude<MfaPhase, 'awaiting_first_enrolment'>;
