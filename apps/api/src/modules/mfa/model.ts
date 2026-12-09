// The mfa module's policy constants (T0.5b, D-039, D-091). All the numbers that shape the second
// factor live here, so a change is one reviewed diff.
import { ROLES } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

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

/** A WebAuthn challenge lives this long, and never longer than its step (design §3.2). */
export const CHALLENGE_LIFETIME_MS = 5 * MINUTE;
/** WebAuthn challenges are 32 random bytes (WebAuthn asks for at least 16). */
export const CHALLENGE_BYTES = 32;

/**
 * The per-account MFA throttle (design §3.10, D-091), charged before every TOTP or code check. The
 * first `freeAttempts` failures carry no delay; after the n-th the next attempt waits
 * `min(maxDelayMs, firstDelayMs * 2^(n - freeAttempts))`: about 27 guesses a day. Passkeys are not
 * throttled, so this cannot lock an admin out of a passkey.
 */
export const MFA_THROTTLE = {
  freeAttempts: 3,
  firstDelayMs: MINUTE,
  maxDelayMs: 60 * MINUTE,
  /** With no failure for this long, the counters start again. */
  decayMs: 24 * 60 * MINUTE,
  /** The failure-pattern alert: this many failures within one window. */
  alertThreshold: 10,
  windowMs: 24 * 60 * MINUTE,
} as const;

/** Recovery codes issued at activation: ten, 128 bits each, shown once (design §1.5). */
export const RECOVERY_CODE_COUNT = 10;
export const CODE_BYTES = 16;
/** A peer reset's enrolment code is valid this long, for a face-to-face handover (design R1). */
export const ENROLMENT_CODE_LIFETIME_MS = 72 * 60 * MINUTE;
/** A 128-bit code is 26 Crockford base32 characters. */
export const CODE_LENGTH = 26;

/** The Relying Party name an authenticator shows: the center's name. */
export const RP_NAME = 'دار الوقار';
/** The TOTP issuer, and the whole otpauth label: no person data goes to an authenticator app. */
export const TOTP_ISSUER = RP_NAME;
/** `user.name` and `user.displayName` in passkey registration: a constant, never a name (§3.4). */
export const PASSKEY_USER_NAME = 'admin';

/** How long the browser may wait on an authenticator, in milliseconds. */
export const WEBAUTHN_TIMEOUT_MS = CHALLENGE_LIFETIME_MS;

// ---- Request and response schemas ----

/** Base64url of at most `bytes` bytes. Decoding and every further check happen in the verifier. */
const base64url = (bytes: number) =>
  z
    .string()
    .max(Math.ceil((bytes * 4) / 3))
    .regex(/^[A-Za-z0-9_-]*$/);

/** The largest credential ID WebAuthn allows (L3 §7.1 step 25). */
const MAX_CREDENTIAL_ID_BYTES = 1023;

export const TotpCodeRequestSchema = z
  .object({ code: z.string().min(1).max(32) })
  .openapi('MfaTotpCodeRequest');

export const PeerResetRequestSchema = z
  .object({ personId: z.string().regex(/^[0-9a-f]{32}$/) })
  .openapi('MfaPeerResetRequest');

export const PeerResetSchema = z
  .object({
    /** Shown once, to hand over face to face. Never stored in plain text, never logged. */
    enrolmentCode: z.string(),
    expiresAt: z.number().int(),
  })
  .openapi('MfaPeerReset');

export const MfaCodeRequestSchema = z
  .object({ code: z.string().min(1).max(64) })
  .openapi('MfaCodeRequest');

const transportsSchema = z
  .array(z.enum(['ble', 'cable', 'hybrid', 'internal', 'nfc', 'smart-card', 'usb']))
  .max(8);

/**
 * Members `PublicKeyCredential.toJSON()` adds that the server never reads. They are accepted, so a
 * standard browser serialisation works, and ignored: no extension is requested, so the results must be
 * empty, and the attachment is a hint only.
 */
const ignoredCredentialMembers = {
  authenticatorAttachment: z.enum(['platform', 'cross-platform']).nullable().optional(),
  clientExtensionResults: z.strictObject({}).optional(),
};

// webauthn:L3-7.2-s3 (the response is an assertion response: exactly these members, plus the ignored
// standard ones)
export const PasskeyAssertionRequestSchema = z
  .object({
    credential: z.strictObject({
      id: base64url(MAX_CREDENTIAL_ID_BYTES).min(1),
      rawId: base64url(MAX_CREDENTIAL_ID_BYTES).min(1),
      type: z.literal('public-key'),
      ...ignoredCredentialMembers,
      response: z.strictObject({
        clientDataJSON: base64url(2048).min(1),
        authenticatorData: base64url(1024).min(1),
        signature: base64url(1024).min(1),
        userHandle: base64url(64).nullable().optional(),
      }),
    }),
  })
  .openapi('PasskeyAssertionRequest');

// webauthn:L3-7.1-s3 (the response is an attestation response: exactly these members, plus the ignored
// standard ones; the key, its algorithm and the authenticator data are read from attestationObject only)
export const PasskeyRegistrationRequestSchema = z
  .object({
    credential: z.strictObject({
      id: base64url(MAX_CREDENTIAL_ID_BYTES).min(1),
      rawId: base64url(MAX_CREDENTIAL_ID_BYTES).min(1),
      type: z.literal('public-key'),
      ...ignoredCredentialMembers,
      response: z.strictObject({
        clientDataJSON: base64url(2048).min(1),
        attestationObject: base64url(16 * 1024).min(1),
        transports: transportsSchema.optional(),
        authenticatorData: base64url(16 * 1024).optional(),
        publicKey: base64url(2048).optional(),
        publicKeyAlgorithm: z.number().int().optional(),
      }),
    }),
  })
  .openapi('PasskeyRegistrationRequest');

const credentialDescriptor = z.object({
  type: z.literal('public-key'),
  id: z.string(),
  transports: transportsSchema.optional(),
});

export const PasskeyRequestOptionsSchema = z
  .object({
    challenge: z.string(),
    rpId: z.string(),
    allowCredentials: z.array(credentialDescriptor),
    userVerification: z.literal('required'),
    timeout: z.number().int(),
  })
  .openapi('PasskeyRequestOptions');

export const PasskeyCreationOptionsSchema = z
  .object({
    challenge: z.string(),
    rp: z.object({ id: z.string(), name: z.string() }),
    user: z.object({ id: z.string(), name: z.string(), displayName: z.string() }),
    pubKeyCredParams: z.array(z.object({ type: z.literal('public-key'), alg: z.number().int() })),
    excludeCredentials: z.array(credentialDescriptor),
    authenticatorSelection: z.object({
      residentKey: z.literal('discouraged'),
      userVerification: z.literal('required'),
    }),
    attestation: z.literal('none'),
    timeout: z.number().int(),
  })
  .openapi('PasskeyCreationOptions');

export const TotpEnrolmentSchema = z
  .object({
    /** The secret in base32, for typing it in by hand. */
    secret: z.string(),
    /** The `otpauth://` URI the web app draws as a QR code. */
    uri: z.string(),
  })
  .openapi('TotpEnrolment');

/** The step a recovery or enrolment code opened: enrol both factors again. */
export const EnrolStepSchema = z
  .object({
    stage: z.literal('enroll'),
    factors: z.array(z.enum(['totp', 'passkey'])),
  })
  .openapi('MfaEnrolStep');

/**
 * The signed-in user a completed second factor answers with. It is accounts' `CurrentUser` view: a
 * model may not import another module (D-062), so the shape is restated here and the contract test
 * (`scripts/lib/contract.test.ts`) fails if the two ever differ.
 */
export const SignedInUserSchema = z
  .object({
    personId: z.string(),
    fullName: z.string().nullable(),
    gender: z.enum(['male', 'female']).nullable(),
    activeRole: z.enum(ROLES),
    roles: z.array(z.enum(ROLES)),
    mustChangePassword: z.boolean(),
  })
  .openapi('MfaSignedInUser');

/** What an enrolment step's completion answers: the factor still to set up, or the finished MFA. */
export const EnrolProgressSchema = z
  .discriminatedUnion('stage', [
    z.object({ stage: z.literal('enroll'), remaining: z.array(z.enum(['totp', 'passkey'])) }),
    z.object({
      stage: z.literal('complete'),
      user: SignedInUserSchema,
      /** Shown once, in this response only. */
      recoveryCodes: z.array(z.string()).length(RECOVERY_CODE_COUNT),
    }),
  ])
  .openapi('MfaEnrolProgress');
