// The Worker's configuration (D-058): string vars and secrets only. Bindings (D1, rate limits) never
// pass through this schema. Errors name the failing keys and issue codes, never the values.
import { z } from 'zod';

// Workers forbids code generation; zod's JIT is never needed (it would fall back anyway).
z.config({ jitless: true });

export const ENVIRONMENTS = ['development', 'staging', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** The secrets every environment must declare in `wrangler.jsonc` (`secrets.required`, S14). */
export const REQUIRED_SECRETS = ['AUTH_THROTTLE_KEY'] as const;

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

/** Plain variables: checked in `wrangler.jsonc` for every environment by `pnpm contract`. */
const varsSchema = z
  .object({
    ENVIRONMENT: z.enum(ENVIRONMENTS),
    // The single origin the web app is served from; the CSRF check compares against it (D-080).
    APP_ORIGIN: z.string().refine(isOrigin),
  })
  .refine((vars) => vars.ENVIRONMENT === 'development' || vars.APP_ORIGIN.startsWith('https://'), {
    path: ['APP_ORIGIN'],
  });

/** Secrets: never in `wrangler.jsonc`, so only the Worker's startup validates their values. */
const secretsSchema = z.object({
  AUTH_THROTTLE_KEY: z.string().refine(isThrottleKey),
});

export interface AppConfig {
  readonly environment: Environment;
  /** The web app's origin, without a trailing slash. */
  readonly appOrigin: string;
  /** Base64 key for the per-account throttle's HMAC (rotating it resets every counter). */
  readonly authThrottleKey: string;
}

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

function issuesOf(error: z.ZodError): ConfigIssue[] {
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
    authThrottleKey: secrets.data.AUTH_THROTTLE_KEY,
  };
}
