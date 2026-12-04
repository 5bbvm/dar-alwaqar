import { describe, expect, it } from 'vitest';
import { createLogger } from '../observability/logger.ts';
import { loadConfig } from './load.ts';
import { ConfigError, parseConfig } from './schema.ts';

const SECRET = 'S3CRET-value-never-logged';

function configErrorOf(env: unknown): ConfigError {
  try {
    parseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) return error;
    throw error;
  }
  throw new Error('expected a ConfigError');
}

describe('parseConfig', () => {
  it.each(['development', 'staging', 'production'] as const)('accepts %s', (environment) => {
    expect(parseConfig({ ENVIRONMENT: environment })).toEqual({ environment });
  });

  it('ignores other keys (bindings and unrelated vars)', () => {
    expect(parseConfig({ ENVIRONMENT: 'staging', DB: {}, OTHER: 'x' })).toEqual({
      environment: 'staging',
    });
  });

  it('names a missing key without any value', () => {
    expect(configErrorOf({}).issues).toEqual([{ path: 'ENVIRONMENT', code: 'invalid_value' }]);
  });

  it('never includes a malformed value in the error', () => {
    const error = configErrorOf({ ENVIRONMENT: SECRET });
    expect(error.message).toBe('Invalid configuration: ENVIRONMENT (invalid_value)');
    expect(JSON.stringify(error.issues)).not.toContain(SECRET);
  });

  it('reports a non-object environment at the root', () => {
    expect(configErrorOf(undefined).message).toBe('Invalid configuration: (root) (invalid_type)');
  });
});

describe('loadConfig', () => {
  it('logs config_invalid with paths only, then rethrows', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    expect(() => loadConfig({ ENVIRONMENT: SECRET }, logger)).toThrow(ConfigError);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? '')).toEqual({
      level: 'error',
      event: 'config_invalid',
      issues: [{ path: 'ENVIRONMENT', code: 'invalid_value' }],
    });
    expect(lines[0]).not.toContain(SECRET);
  });

  it('returns the configuration when it is valid', () => {
    const logger = createLogger({ minLevel: 'info', sink: () => {} });
    expect(loadConfig({ ENVIRONMENT: 'production' }, logger)).toEqual({
      environment: 'production',
    });
  });

  it('rethrows unexpected errors without logging them as configuration errors', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
    const hostile = {
      get ENVIRONMENT(): string {
        throw new RangeError('boom');
      },
    };
    expect(() => loadConfig(hostile, logger)).toThrow(RangeError);
    expect(lines).toEqual([]);
  });
});
