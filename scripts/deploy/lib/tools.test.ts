import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Manifest {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}
const read = (path: string): Manifest => JSON.parse(readFileSync(path, 'utf8')) as Manifest;

describe('tools/deploy, the only package the token jobs install (D-105)', () => {
  const tools = read('tools/deploy/package.json');

  it('holds wrangler only, with no scripts', () => {
    expect(Object.keys(tools.dependencies ?? {})).toEqual(['wrangler']);
    expect(tools.devDependencies).toBeUndefined();
    expect(tools.scripts).toBeUndefined();
  });

  it('pins the same wrangler as apps/api, exactly', () => {
    const api = read('apps/api/package.json');
    expect(tools.dependencies?.['wrangler']).toMatch(/^\d+\.\d+\.\d+$/);
    expect(tools.dependencies?.['wrangler']).toBe(api.devDependencies?.['wrangler']);
  });
});
