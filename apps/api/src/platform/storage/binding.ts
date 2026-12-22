// The R2 bucket bindings, checked on the first use of an isolate (D-107, D-111): without its bucket
// the Worker serves only 503s and runs no job, so an erasure can never go unrecorded because of it.
import { ConfigError } from '../config/schema.ts';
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
