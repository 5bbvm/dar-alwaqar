// The D1 binding is checked on the first use of an isolate (D-111): without it every request
// gets a 503. The binding itself is never printed.
import { ConfigError } from '../config/schema.ts';
import type { D1Like } from './database.ts';

const isD1 = (value: unknown): value is D1Like =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { prepare?: unknown }).prepare === 'function' &&
  typeof (value as { batch?: unknown }).batch === 'function';

/** Returns the D1 binding `name` from the environment, or throws a `ConfigError`. */
export function requireD1(env: unknown, name: string): D1Like {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, name) : undefined;
  if (!isD1(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return value;
}
