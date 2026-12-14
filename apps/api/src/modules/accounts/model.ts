// The accounts module's schemas, policy constants and thresholds (D-040, D-073 to D-077). All the
// numbers that shape authentication live here, so a change is one reviewed diff.
import { ROLES, type Role } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/**
 * Session lifetimes (D-040). The resolver applies the admin ones to any account holding the role;
 * the admin absolute life runs from the second factor (T0.5b).
 */
export const LIFETIMES = {
  standard: { idleMs: 30 * DAY, absoluteMs: 90 * DAY },
  admin: { idleMs: 12 * HOUR, absoluteMs: 7 * DAY },
} as const;

/** Sliding expiry writes at most once in this interval. */
export const TOUCH_INTERVAL_MS = 5 * MINUTE;
/** The password must have been proven this recently before a sensitive action (D-040). */
export const REAUTH_WINDOW_MS = 5 * MINUTE;

/**
 * Brute-force throttling (D-025, D-075). The first `freeAttempts` attempts carry no delay; after the
 * n-th the next attempt waits `min(maxDelayMs, firstDelayMs * 2^(n - freeAttempts))`. That allows
 * about 96 guesses a day against a random 8-digit code. There is no hard lock.
 */
export const THROTTLE = {
  freeAttempts: 5,
  firstDelayMs: MINUTE,
  maxDelayMs: 15 * MINUTE,
  /** With no failure for this long, the counters start again. */
  decayMs: DAY,
  /** The failure-pattern alert: this many failures within one window (T2 threshold). */
  alertThreshold: 20,
  windowMs: DAY,
} as const;

/** At most this many expired rows are deleted per write batch (S9). */
export const HOUSEKEEPING_LIMIT = 50;

/** Logins, re-authentications and password changes in flight per isolate (S17, D-034). */
export const MAX_HASHES_IN_FLIGHT = 4;
/** Retry-After for a request refused because the isolate is busy. */
export const BUSY_RETRY_AFTER_SECONDS = 1;
/** Retry-After for a request refused by the per-IP limit, whose window is one minute (D-025). */
export const IP_LIMIT_RETRY_AFTER_SECONDS = 60;

/**
 * The role a session starts in when the account holds several: the first of these it holds. An
 * admin holder starts as admin once MFA is complete (T0.5b, design §1.2).
 */
export const DEFAULT_ROLE_ORDER: readonly Role[] = ['admin', 'teacher', 'parent', 'student'];

// The numbers the web app also states live in the shared package (D-074).
export { DIGIT_RUN_LENGTH, LOGIN_CODE_LENGTH, PASSWORD_LIMITS } from '@dar-alwaqar/shared';

/** A password may not contain these, in any case or spacing (D-074). Name parts come from the person. */
export const CENTER_NAME_TERMS: readonly string[] = ['دار الوقار', 'dar alwaqar', 'dar al-waqar'];
/** Name parts shorter than this many letters are ignored by the context check. */
export const NAME_PART_MIN_LETTERS = 3;

const RoleSchema = z.enum(ROLES);

export const LoginRequestSchema = z
  .object({
    code: z.string().min(1).max(64),
    password: z.string().min(1).max(512),
  })
  .openapi('LoginRequest');

export const ReauthRequestSchema = z
  .object({ password: z.string().min(1).max(512) })
  .openapi('ReauthRequest');

export const ChangePasswordRequestSchema = z
  .object({ newPassword: z.string().min(1).max(512) })
  .openapi('ChangePasswordRequest');

export const SwitchRoleRequestSchema = z.object({ role: RoleSchema }).openapi('SwitchRoleRequest');

/** The signed-in user, as the web app needs it (never a secret). */
export const CurrentUserSchema = z
  .object({
    personId: z.string(),
    fullName: z.string().nullable(),
    gender: z.enum(['male', 'female']).nullable(),
    activeRole: RoleSchema,
    roles: z.array(RoleSchema),
    mustChangePassword: z.boolean(),
  })
  .openapi('CurrentUser');
export type CurrentUser = z.infer<typeof CurrentUserSchema>;

/**
 * The centre's active admins (T0.7b): the peer reset picks from them, and the security notices name
 * them. ID and name only (data minimisation); `self` marks the caller.
 */
export const AdminListSchema = z
  .object({
    admins: z.array(
      z.object({ personId: z.string(), fullName: z.string(), self: z.boolean() }).strict(),
    ),
  })
  .strict()
  .openapi('AdminList');
export type AdminList = z.infer<typeof AdminListSchema>;

/**
 * The password was right and the account holds the admin role: a second-factor step was opened
 * (T0.5b). `verify` lists the factors that can complete it, `enroll` the factors to set up. No
 * session exists yet.
 */
export const PendingLoginSchema = z
  .object({
    stage: z.enum(['verify', 'enroll']),
    factors: z.array(z.enum(['totp', 'passkey', 'code'])),
  })
  .openapi('PendingLogin');
