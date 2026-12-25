// The error counter (T0.8e, D-109): one data point of closed values per error, never a throw.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { createErrorCounter, type DatasetLike, requireErrorCounter } from './error-counter.ts';

function recordingDataset(): DatasetLike & { readonly points: unknown[] } {
  const points: unknown[] = [];
  return { points, writeDataPoint: (point) => points.push(point) };
}

describe('the error counter', () => {
  it('writes the source as the index and the source and kind as blobs, nothing else', () => {
    const dataset = recordingDataset();
    createErrorCounter(dataset).count('api', 'request_failed');
    createErrorCounter(dataset).count('browser', 'chunk');
    expect(dataset.points).toEqual([
      { indexes: ['api'], blobs: ['api', 'request_failed'], doubles: [1] },
      { indexes: ['browser'], blobs: ['browser', 'chunk'], doubles: [1] },
    ]);
  });

  it('never throws when the write fails', () => {
    const counter = createErrorCounter({
      writeDataPoint: () => {
        throw new Error('quota');
      },
    });
    expect(() => counter.count('job', 'job_failed')).not.toThrow();
  });

  it('takes the real binding from the Wrangler file', () => {
    expect(() => requireErrorCounter(env, 'ERRORS').count('api', 'request_failed')).not.toThrow();
  });

  it('refuses a missing or wrong binding (D-111)', () => {
    expect(() => requireErrorCounter({}, 'ERRORS')).toThrow(ConfigError);
    expect(() => requireErrorCounter({ ERRORS: {} }, 'ERRORS')).toThrow(ConfigError);
    expect(() => requireErrorCounter(null, 'ERRORS')).toThrow(ConfigError);
  });
});
