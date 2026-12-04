import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { ConfigError } from '../config/schema.ts';
import { createLogger } from '../observability/logger.ts';
import { loadDatabase, requireD1 } from './binding.ts';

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
});

describe('loadDatabase', () => {
  it('builds the database from DB', () => {
    expect(loadDatabase(env, createLogger({ minLevel: 'error', sink: () => {} }))).toHaveProperty(
      'commit',
    );
  });

  it('logs config_invalid without the value, then rethrows', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'error', sink: (_level, line) => lines.push(line) });
    expect(() => loadDatabase({ DB: 'S3CRET-not-a-binding' }, logger)).toThrow(ConfigError);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain('"event":"config_invalid"');
    expect(lines[0]).toContain('"code":"binding_missing"');
    expect(lines[0]).not.toContain('S3CRET');
  });

  it('rethrows other errors without logging', () => {
    const lines: string[] = [];
    const logger = createLogger({ minLevel: 'error', sink: (_level, line) => lines.push(line) });
    const hostile = {
      get DB(): never {
        throw new TypeError('boom');
      },
    };
    expect(() => loadDatabase(hostile, logger)).toThrow(TypeError);
    expect(lines).toEqual([]);
  });
});
