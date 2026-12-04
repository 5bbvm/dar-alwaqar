// The D1 binding is checked at global scope with the configuration (D-058): without it the Worker
// refuses to load. The binding itself is never printed.
import { ConfigError } from '../config/schema.ts';
import type { Logger } from '../observability/logger.ts';
import { createDatabase, type D1Like, type Database } from './database.ts';

const isD1 = (value: unknown): value is D1Like =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { prepare?: unknown }).prepare === 'function' &&
  typeof (value as { batch?: unknown }).batch === 'function';

/** Returns the D1 binding `name` from the environment, or throws a `ConfigError`. */
export function requireD1(env: unknown, name: string): D1Like {
  const value =
    typeof env === 'object' && env !== null ? (env as Record<string, unknown>)[name] : undefined;
  if (!isD1(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return value;
}

/** Builds the database from the `DB` binding; on failure logs `config_invalid` and rethrows. */
export function loadDatabase(env: unknown, logger: Logger): Database {
  try {
    return createDatabase(requireD1(env, 'DB'));
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ event: 'config_invalid', issues: error.issues });
    }
    throw error;
  }
}
