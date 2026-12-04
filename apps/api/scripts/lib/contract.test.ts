import { describe, expect, it } from 'vitest';
import { buildContract, sortKeys } from './contract.ts';

describe('sortKeys', () => {
  it('sorts object keys recursively and keeps array order', () => {
    expect(JSON.stringify(sortKeys({ b: 1, a: [{ d: 1, c: 2 }, null] }))).toBe(
      '{"a":[{"c":2,"d":1},null],"b":1}',
    );
  });
});

describe('buildContract', () => {
  const contract = JSON.parse(buildContract()) as {
    openapi: string;
    paths: Record<string, unknown>;
    components: { schemas: Record<string, unknown> };
  };

  it('is deterministic', () => {
    expect(buildContract()).toBe(buildContract());
  });

  it('is OpenAPI 3.1 with the real routes only, never the test routes', () => {
    expect(contract.openapi).toBe('3.1.0');
    expect(Object.keys(contract.paths).sort()).toEqual([
      '/api/auth/login',
      '/api/auth/logout',
      '/api/auth/me',
      '/api/auth/password',
      '/api/auth/reauth',
      '/api/auth/role',
      '/api/health',
    ]);
  });

  it('declares the problem schema used by every error response', () => {
    expect(Object.keys(contract.components.schemas)).toContain('Problem');
  });
});
