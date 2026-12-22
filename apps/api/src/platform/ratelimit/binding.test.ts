import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { requireRateLimiter, UNAVAILABLE_RATE_LIMITER } from './binding.ts';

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

  it('rethrows an error other than a missing binding', () => {
    const hostile = {
      get LIMITER(): never {
        throw new RangeError('boom');
      },
    };
    expect(() => requireRateLimiter(hostile, 'LIMITER')).toThrow(RangeError);
  });
});

describe('UNAVAILABLE_RATE_LIMITER', () => {
  it('fails every call', async () => {
    await expect(UNAVAILABLE_RATE_LIMITER.limit({ key: 'x' })).rejects.toThrow('No rate limiter');
  });
});
