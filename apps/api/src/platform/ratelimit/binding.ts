// The Workers rate-limit binding, used only for generous per-IP limits (D-025): it is per location
// and eventually consistent, so it is never the control that protects an account. Checked at global
// scope with the configuration (D-058). Structural types keep Node tooling type-checking.
import { ConfigError } from '../config/schema.ts';
import type { Logger } from '../observability/logger.ts';

export interface RateLimiter {
  /** Counts one request against `key`; `success` is false once the limit is exceeded. */
  limit(options: { readonly key: string }): Promise<{ readonly success: boolean }>;
}

const isRateLimiter = (value: unknown): value is RateLimiter =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { limit?: unknown }).limit === 'function';

/** Returns the rate-limit binding `name`, or throws a `ConfigError`. */
export function requireRateLimiter(env: unknown, name: string): RateLimiter {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, name) : undefined;
  if (!isRateLimiter(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return value;
}

/** Loads the limiter; on failure logs `config_invalid` and rethrows. */
export function loadRateLimiter(env: unknown, name: string, logger: Logger): RateLimiter {
  try {
    return requireRateLimiter(env, name);
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ event: 'config_invalid', issues: error.issues });
    }
    throw error;
  }
}

/** For apps built outside a request path and tests that never reach a limiter. */
export const UNAVAILABLE_RATE_LIMITER: RateLimiter = {
  limit: async () => {
    throw new Error('No rate limiter in this context.');
  },
};
