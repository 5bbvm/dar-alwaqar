// The Worker's configuration (D-058): string vars and secrets only. Bindings (D1, rate limits) never
// pass through this schema. Errors name the failing keys and issue codes, never the values.
import { z } from 'zod';
import { fromBase64, fromBase64Url, toHex } from '../crypto/encoding.ts';
import { isKeyring, parseKeyring } from '../crypto/keyring.ts';
import { isVapidKey } from '../push/vapid.ts';

// Workers forbids code generation; zod's JIT is never needed (it would fall back anyway).
z.config({ jitless: true });

export const ENVIRONMENTS = ['development', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** `closed`: the API answers 503, until the erasures are repeated after a restore (D-107). */
export const SERVICE_MODES = ['open', 'closed'] as const;
export type ServiceMode = (typeof SERVICE_MODES)[number];

/** The secrets every environment must declare in `wrangler.jsonc` (`secrets.required`, S14). */
export const REQUIRED_SECRETS = [
  'AUTH_THROTTLE_KEY',
  'MFA_TOTP_KEYS',
  'MFA_RECOVERY_KEYS',
  'NOTES_KEYS',
  'VAPID_PRIVATE_KEY',
] as const;

/** The smallest throttle key: 32 bytes once decoded. */
const THROTTLE_KEY_MIN_BYTES = 32;

const isOrigin = (value: string): boolean => {
  try {
    const url = new URL(value);
    return (url.protocol === 'https:' || url.protocol === 'http:') && url.origin === value;
  } catch {
    return false;
  }
};

/** Standard base64 that decodes to at least `THROTTLE_KEY_MIN_BYTES` bytes. */
const isThrottleKey = (value: string): boolean => {
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(value) || value.length % 4 !== 0) return false;
  try {
    return atob(value).length >= THROTTLE_KEY_MIN_BYTES;
  } catch {
    return false;
  }
};

/**
 * Whether the origin's host can be a deployed WebAuthn RP ID: a registrable domain name, never
 * `localhost` or an IP literal (WebAuthn L3 §5.1.3 refuses IPs; `localhost` is development only).
 */
const isDeployableRpId = (value: string): boolean => {
  try {
    const host = new URL(value).hostname;
    if (host === 'localhost' || host.endsWith('.localhost')) return false;
    if (host.startsWith('[')) return false;
    if (/^[0-9.]+$/.test(host)) return false;
    return host.includes('.');
  } catch {
    return false;
  }
};

/** Plain variables: checked in `wrangler.jsonc` for every environment by `pnpm contract`. */
const varsSchema = z
  .object({
    ENVIRONMENT: z.enum(ENVIRONMENTS),
    // The single origin the web app is served from; the CSRF check compares against it (D-080).
    APP_ORIGIN: z.string().refine(isOrigin),
    SERVICE_MODE: z.enum(SERVICE_MODES),
  })
  .refine((vars) => vars.ENVIRONMENT === 'development' || vars.APP_ORIGIN.startsWith('https://'), {
    path: ['APP_ORIGIN'],
  })
  // The RP ID derives from APP_ORIGIN; a passkey bound to a wrong RP ID is unusable later.
  .refine((vars) => vars.ENVIRONMENT === 'development' || isDeployableRpId(vars.APP_ORIGIN), {
    path: ['APP_ORIGIN'],
  });

/** Secrets: never in `wrangler.jsonc`, so only the Worker's startup validates their values. */
/**
 * No key serves two purposes: the throttle key and every key of the three rings are distinct bytes, so one
 * key never does both AES-GCM and HMAC (design §3.6), nor opens both a sign-in secret and a note. The push key is
 * none of them either. Judged only once each field is valid.
 */
const keysAreSeparate = (secrets: {
  AUTH_THROTTLE_KEY: string;
  MFA_TOTP_KEYS: string;
  MFA_RECOVERY_KEYS: string;
  NOTES_KEYS: string;
  VAPID_PRIVATE_KEY: string;
}): boolean => {
  // zod runs this even when a field failed; that field's own issue is reported, so pass here.
  if (
    !isThrottleKey(secrets.AUTH_THROTTLE_KEY) ||
    !isKeyring(secrets.MFA_TOTP_KEYS, 'aes-gcm') ||
    !isKeyring(secrets.MFA_RECOVERY_KEYS, 'hmac') ||
    !isKeyring(secrets.NOTES_KEYS, 'aes-gcm') ||
    !isVapidKey(secrets.VAPID_PRIVATE_KEY)
  ) {
    return true;
  }
  const keys = [
    ...parseKeyring(secrets.MFA_TOTP_KEYS, 'aes-gcm').entries.values(),
    ...parseKeyring(secrets.MFA_RECOVERY_KEYS, 'hmac').entries.values(),
    ...parseKeyring(secrets.NOTES_KEYS, 'aes-gcm').entries.values(),
  ].map((entry) => toHex(entry.bytes));
  keys.push(toHex(fromBase64(secrets.AUTH_THROTTLE_KEY)));
  keys.push(toHex(fromBase64Url(secrets.VAPID_PRIVATE_KEY)));
  return new Set(keys).size === keys.length;
};

const secretsSchema = z
  .object({
    AUTH_THROTTLE_KEY: z.string().refine(isThrottleKey),
    // Keyrings, `id:base64,...`, first entry current (design §3.6). Separate secrets, never shared.
    MFA_TOTP_KEYS: z.string().refine((value) => isKeyring(value, 'aes-gcm')),
    MFA_RECOVERY_KEYS: z.string().refine((value) => isKeyring(value, 'hmac')),
    NOTES_KEYS: z.string().refine((value) => isKeyring(value, 'aes-gcm')),
    // One P-256 private key, base64url (D-143). Every phone's address is tied to its public half.
    VAPID_PRIVATE_KEY: z.string().refine(isVapidKey),
  })
  .refine(keysAreSeparate, { path: ['MFA_KEYS_SEPARATE'] });

export interface AppConfig {
  readonly environment: Environment;
  /** The web app's origin, without a trailing slash. */
  readonly appOrigin: string;
  readonly serviceMode: ServiceMode;
  /** Base64 key for the per-account throttle's HMAC (rotating it resets every counter). */
  readonly authThrottleKey: string;
  /** The AES-256-GCM keyring that seals TOTP secrets. */
  readonly mfaTotpKeys: string;
  /** The HMAC-SHA-256 keyring for recovery and enrolment codes. */
  readonly mfaRecoveryKeys: string;
  /** The AES-256-GCM keyring that seals what teachers write about a student (D-136). */
  readonly notesKeys: string;
  /** The P-256 key that signs every push (D-143). */
  readonly vapidPrivateKey: string;
}

/** The WebAuthn RP ID: the exact host of the app's origin (design §3.4). */
export const rpIdOf = (appOrigin: string): string => new URL(appOrigin).hostname;

export interface ConfigIssue {
  readonly path: string;
  readonly code: string;
}

export class ConfigError extends Error {
  readonly issues: readonly ConfigIssue[];

  constructor(issues: readonly ConfigIssue[]) {
    super(
      `Invalid configuration: ${issues.map((issue) => `${issue.path} (${issue.code})`).join(', ')}`,
    );
    this.name = 'ConfigError';
    this.issues = issues;
  }
}

export function issuesOf(error: z.ZodError): ConfigIssue[] {
  const issues = error.issues.map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    code: issue.code,
  }));
  // A cross-field rule can repeat a field's own issue; one line per path and code is enough.
  return issues.filter(
    (issue, index) =>
      issues.findIndex((other) => other.path === issue.path && other.code === issue.code) === index,
  );
}

/** Validates the plain vars only (the config check, which cannot see secrets). */
export function parseVars(env: unknown): { environment: Environment; appOrigin: string } {
  const result = varsSchema.safeParse(env);
  if (!result.success) throw new ConfigError(issuesOf(result.error));
  return { environment: result.data.ENVIRONMENT, appOrigin: result.data.APP_ORIGIN };
}

/** Validates vars and secrets together. Unknown keys (bindings, other vars) are ignored. */
export function parseConfig(env: unknown): AppConfig {
  const vars = varsSchema.safeParse(env);
  const secrets = secretsSchema.safeParse(env);
  const issues = [
    ...(vars.success ? [] : issuesOf(vars.error)),
    ...(secrets.success ? [] : issuesOf(secrets.error)),
  ];
  if (!vars.success || !secrets.success) throw new ConfigError(issues);
  return {
    environment: vars.data.ENVIRONMENT,
    appOrigin: vars.data.APP_ORIGIN,
    serviceMode: vars.data.SERVICE_MODE,
    authThrottleKey: secrets.data.AUTH_THROTTLE_KEY,
    mfaTotpKeys: secrets.data.MFA_TOTP_KEYS,
    mfaRecoveryKeys: secrets.data.MFA_RECOVERY_KEYS,
    notesKeys: secrets.data.NOTES_KEYS,
    vapidPrivateKey: secrets.data.VAPID_PRIVATE_KEY,
  };
}
