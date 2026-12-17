// The R2 bucket bindings, checked at global scope with the configuration (D-058, D-107): without its
// bucket the Worker never loads, so an erasure can never go unrecorded because of a missing binding.
import { ConfigError } from '../config/schema.ts';
import type { Logger } from '../observability/logger.ts';
import { createObjectStore, type ObjectStore, type R2Like } from './object-store.ts';

const isBucket = (value: unknown): value is R2Like =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { put?: unknown }).put === 'function' &&
  typeof (value as { list?: unknown }).list === 'function';

/** The bucket binding `name` as an object store, or a `ConfigError`. */
export function requireObjectStore(env: unknown, name: string): ObjectStore {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, name) : undefined;
  if (!isBucket(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return createObjectStore(value);
}

/** Loads the store; on failure logs `config_invalid` and rethrows. */
export function loadObjectStore(env: unknown, name: string, logger: Logger): ObjectStore {
  try {
    return requireObjectStore(env, name);
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ event: 'config_invalid', issues: error.issues });
    }
    throw error;
  }
}
