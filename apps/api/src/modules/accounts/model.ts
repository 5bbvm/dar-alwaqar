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
/** A temporary password opens the account for this long (T1.3a, Q6): a lost slip stops being a key. */
export const TEMPORARY_PASSWORD_MS = 14 * DAY;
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

// ---- Managing people and accounts (T1.3a) ----

/** The roles an admin gives here. The admin role has its own path (T1.3c); students have no accounts yet (D-119). */
export const MANAGED_ROLES = ['teacher', 'parent'] as const;
export type ManagedRole = (typeof MANAGED_ROLES)[number];

const PersonIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
/** Checked by the people module's own schema in the service (one rule for every writer). */
const PersonFields = {
  fullName: z.string().min(1).max(200),
  gender: z.enum(['male', 'female']),
};

export const CreateAccountRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of creating a second person. */
    personId: PersonIdSchema,
    ...PersonFields,
    roles: z
      .array(z.enum(MANAGED_ROLES))
      .min(1)
      .max(MANAGED_ROLES.length)
      .refine((roles) => new Set(roles).size === roles.length),
  })
  .openapi('CreateAccountRequest');
export type CreateAccountRequest = z.infer<typeof CreateAccountRequestSchema>;

/** What the printed slip needs. The password appears here once and is never stored. */
export const AccountSlipSchema = z
  .object({
    personId: z.string(),
    fullName: z.string(),
    loginCode: z.string(),
    temporaryPassword: z.string(),
    expiresAt: z.number().int(),
  })
  .openapi('AccountSlip');
export type AccountSlip = z.infer<typeof AccountSlipSchema>;

// ---- The admins themselves (T1.3c, D-127) ----

export const AddAdminRequestSchema = z
  .strictObject({ personId: PersonIdSchema, ...PersonFields })
  .openapi('AddAdminRequest');
export type AddAdminRequest = z.infer<typeof AddAdminRequestSchema>;

/** What a new admin is handed face to face: the setup code beside the slip. Each appears here once. */
export const AdminSlipSchema = AccountSlipSchema.extend({
  enrolmentCode: z.string(),
  enrolmentCodeExpiresAt: z.number().int(),
}).openapi('AdminSlip');
export type AdminSlip = z.infer<typeof AdminSlipSchema>;

/** For an existing account, whose owner keeps their password. */
export const AdminSetupCodeSchema = z
  .object({ enrolmentCode: z.string(), enrolmentCodeExpiresAt: z.number().int() })
  .openapi('AdminSetupCode');
export type AdminSetupCode = z.infer<typeof AdminSetupCodeSchema>;

/** Every admin, disabled ones too, for the page that manages them. */
export const AdminMembersSchema = z
  .object({
    admins: z.array(
      z.object({
        personId: z.string(),
        fullName: z.string(),
        self: z.boolean(),
        status: z.enum(['active', 'disabled']),
        /** The second factor is set up and in use. */
        secondFactor: z.boolean(),
        /** Never finished setting up: a new slip and code can be issued. */
        reissuable: z.boolean(),
      }),
    ),
  })
  .openapi('AdminMembers');
export type AdminMembers = z.infer<typeof AdminMembersSchema>;

export const AccountParamsSchema = z.object({ personId: PersonIdSchema });
export const AccountRoleParamsSchema = z.object({
  personId: PersonIdSchema,
  role: z.enum(MANAGED_ROLES),
});

export const UpdatePersonRequestSchema = z
  .strictObject({ ...PersonFields, version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER) })
  .openapi('UpdatePersonRequest');
export type UpdatePersonRequest = z.infer<typeof UpdatePersonRequestSchema>;

export const PersonDetailsSchema = z
  .object({ fullName: z.string(), gender: z.enum(['male', 'female']), version: z.number().int() })
  .openapi('PersonDetails');
export type PersonDetails = z.infer<typeof PersonDetailsSchema>;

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
