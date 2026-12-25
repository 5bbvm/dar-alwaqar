import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { requireD1 } from './binding.ts';

describe('requireD1', () => {
  it('returns the D1 binding', () => {
    expect(requireD1(env, 'DB')).toBe(env.DB);
  });

  it.each([
    ['a missing binding', {}],
    ['a value that is not a binding', { DB: 'S3CRET-not-a-binding' }],
    ['an object without batch', { DB: { prepare: () => undefined } }],
    ['no environment', null],
  ])('refuses %s with a binding_missing issue', (_label, value) => {
    expect(() => requireD1(value, 'DB')).toThrow(
      new ConfigError([{ path: 'DB', code: 'binding_missing' }]),
    );
  });

  it('never puts the value in the error', () => {
    expect(() => requireD1({ DB: 'S3CRET-not-a-binding' }, 'DB')).toThrow(
      expect.objectContaining({ message: expect.not.stringContaining('S3CRET') }),
    );
  });

  it('rethrows an error other than a missing binding', () => {
    const hostile = {
      get DB(): never {
        throw new TypeError('boom');
      },
    };
    expect(() => requireD1(hostile, 'DB')).toThrow(TypeError);
  });
});
