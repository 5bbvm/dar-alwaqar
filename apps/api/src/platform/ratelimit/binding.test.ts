import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { createLogger } from '../observability/logger.ts';
import { loadRateLimiter, requireRateLimiter, UNAVAILABLE_RATE_LIMITER } from './binding.ts';

describe('requireRateLimiter', () => {
  it('returns the LOGIN_IP_LIMITER binding declared in wrangler.jsonc', async () => {
    const limiter = requireRateLimiter(env, 'LOGIN_IP_LIMITER');
    expect(limiter).toBe(env.LOGIN_IP_LIMITER);
    expect(await limiter.limit({ key: 'binding-test' })).toHaveProperty('success');
  });

  it.each([
    ['a missing binding', {}],
    ['a value that is not a binding', { LIMITER: 'S3CRET-not-a-binding' }],
    ['no environment', null],
  ])('refuses %s with a binding_missing issue', (_label, value) => {
    expect(() => requireRateLimiter(value, 'LIMITER')).toThrow(
      new ConfigError([{ path: 'LIMITER', code: 'binding_missing' }]),
    );
  });
});

describe('loadRateLimiter', () => {
  it('logs config_invalid without the value, then rethrows', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'error', sink: (_level, line) => lines.push(line) });
    expect(() => loadRateLimiter({ LIMITER: 'S3CRET' }, 'LIMITER', logger)).toThrow(ConfigError);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"code":"binding_missing"');
    expect(lines[0]).not.toContain('S3CRET');
  });

  it('returns a valid limiter', () => {
    const limiter = { limit: async () => ({ success: true }) };
    const logger = createLogger({ minLevel: 'error', sink: () => {} });
    expect(loadRateLimiter({ LIMITER: limiter }, 'LIMITER', logger)).toBe(limiter);
  });

  it('rethrows unexpected errors without logging them as configuration errors', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'error', sink: (_level, line) => lines.push(line) });
    const hostile = {
      get LIMITER(): never {
        throw new RangeError('boom');
      },
    };
    expect(() => loadRateLimiter(hostile, 'LIMITER', logger)).toThrow(RangeError);
    expect(lines).toEqual([]);
  });
});

describe('UNAVAILABLE_RATE_LIMITER', () => {
  it('fails every call', async () => {
    await expect(UNAVAILABLE_RATE_LIMITER.limit({ key: 'x' })).rejects.toThrow('No rate limiter');
  });
});
