// The error counter (T0.8e, D-109): one Analytics Engine data point per error, holding only where it
// happened and a closed kind. Never a message, a path, an ID or an address, so nothing personal can be
// counted. Writing never throws: a failed count must not turn into a second failure.
import { ConfigError } from '../config/schema.ts';
import type { Logger } from './logger.ts';

export const ERROR_SOURCES = ['api', 'job', 'browser'] as const;
export type ErrorSource = (typeof ERROR_SOURCES)[number];

export const ERROR_KINDS = [
  // The API Worker: a request that ended in a 500, a job that threw, a cron no job runs on.
  'request_failed',
  'job_failed',
  'unknown_schedule',
  // The web app (the report route's closed list).
  'render',
  'uncaught',
  'rejection',
  'chunk',
] as const;
export type ErrorKind = (typeof ERROR_KINDS)[number];

export interface ErrorCounter {
  count(source: ErrorSource, kind: ErrorKind): void;
}

/** The part of an Analytics Engine dataset binding the counter uses. */
export interface DatasetLike {
  writeDataPoint(point: {
    readonly indexes?: readonly string[];
    readonly blobs?: readonly string[];
    readonly doubles?: readonly number[];
  }): void;
}

const isDataset = (value: unknown): value is DatasetLike =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as { writeDataPoint?: unknown }).writeDataPoint === 'function';

/** The dataset's columns: index1 and blob1 are the source, blob2 the kind, double1 is 1. */
export function createErrorCounter(dataset: DatasetLike): ErrorCounter {
  return {
    count(source, kind) {
      try {
        dataset.writeDataPoint({ indexes: [source], blobs: [source, kind], doubles: [1] });
      } catch {
        // Counting is best effort; the error itself is already in the log.
      }
    },
  };
}

/** Returns the dataset binding `name` as a counter, or throws a `ConfigError`. */
export function requireErrorCounter(env: unknown, name: string): ErrorCounter {
  const value: unknown =
    typeof env === 'object' && env !== null ? Reflect.get(env, name) : undefined;
  if (!isDataset(value)) throw new ConfigError([{ path: name, code: 'binding_missing' }]);
  return createErrorCounter(value);
}

/** Loads the counter; on failure logs `config_invalid` and rethrows (D-058). */
export function loadErrorCounter(env: unknown, name: string, logger: Logger): ErrorCounter {
  try {
    return requireErrorCounter(env, name);
  } catch (error) {
    if (error instanceof ConfigError) {
      logger.error({ event: 'config_invalid', issues: error.issues });
    }
    throw error;
  }
}

/** For tests and for apps built outside a request path: counts nothing. */
export const NO_ERROR_COUNTER: ErrorCounter = { count: () => {} };
