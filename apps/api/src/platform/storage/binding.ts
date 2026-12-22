// The R2 bucket bindings, checked on the first use of an isolate (D-107, D-111): without its bucket
// the Worker serves only 503s and runs no job, so an erasure can never go unrecorded because of it.
import { ConfigError } from '../config/schema.ts';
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

/** The bucket binding `name`, to be seen as a store or a reader, or a `ConfigError`. */
export function requireBucket(env: unknown, name: string): Bucket {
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
