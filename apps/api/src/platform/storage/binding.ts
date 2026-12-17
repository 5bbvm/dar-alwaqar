// The R2 bucket bindings, checked at global scope with the configuration (D-058, D-107): without its
// bucket the Worker never loads, so an erasure can never go unrecorded because of a missing binding.
import { ConfigError } from '../config/schema.ts';
import type { Logger } from '../observability/logger.ts';
import {
  createObjectReader,
  createObjectStore,
  type ObjectReader,
  type ObjectStore,
  type R2Like,
  type R2ReadLike,
} from './object-store.ts';

type Bucket = R2Like & R2ReadLike;

const isBucket = (value: unknown): value is Bucket =>
  typeof value === 'object' &&
  value !== null &&
  (['put', 'get', 'list'] as const).every(
    (method) => typeof (value as Record<string, unknown>)[method] === 'function',
  );

function requireBucket(env: unknown, name: string): Bucket {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, name) : undefined;
  if (!isBucket(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return value;
}

/** The bucket binding `name` as an object store, or a `ConfigError`. */
export const requireObjectStore = (env: unknown, name: string): ObjectStore =>
  createObjectStore(requireBucket(env, name));

/** The bucket binding `name` as a reader, which cannot write, or a `ConfigError`. */
export const requireObjectReader = (env: unknown, name: string): ObjectReader =>
  createObjectReader(requireBucket(env, name));

function logged<T>(load: () => T, logger: Logger): T {
  try {
    return load();
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ event: 'config_invalid', issues: error.issues });
    }
    throw error;
  }
}

/** Loads the store; on failure logs `config_invalid` and rethrows. */
export const loadObjectStore = (env: unknown, name: string, logger: Logger): ObjectStore =>
  logged(() => requireObjectStore(env, name), logger);

/** Loads the reader; on failure logs `config_invalid` and rethrows. */
export const loadObjectReader = (env: unknown, name: string, logger: Logger): ObjectReader =>
  logged(() => requireObjectReader(env, name), logger);
