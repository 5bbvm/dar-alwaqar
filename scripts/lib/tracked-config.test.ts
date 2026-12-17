import { describe, expect, it } from 'vitest';
import { trackedConfigFindings } from './tracked-config.ts';

describe('trackedConfigFindings', () => {
  it('allows the example overrides file and the two wrangler configs', () => {
    expect(
      trackedConfigFindings([
        'apps/api/.dev.vars.example',
        'apps/api/wrangler.jsonc',
        'apps/api/wrangler.jobs.jsonc',
        'README.md',
      ]),
    ).toEqual([]);
  });

  it.each([
    ['.env', 'an .env file'],
    ['apps/api/.env', 'an .env file'],
    ['apps/api/.env.staging.local', 'an .env file'],
    ['apps/api/.dev.vars', 'a .dev.vars file'],
    ['apps/api/.dev.vars.staging', 'a .dev.vars file'],
    ['apps/api/.wrangler/deploy/config.json', 'a .wrangler/ folder'],
    ['.pnpmfile.cjs', 'a pnpmfile'],
    ['.npmrc', 'an .npmrc'],
    ['tools/deploy/.npmrc', 'an .npmrc'],
    ['apps/api/wrangler.toml', 'a wrangler configuration'],
    ['wrangler.json', 'a wrangler configuration'],
    ['apps/api/wrangler.other.jsonc', 'a wrangler configuration'],
  ])('refuses %s', (file, rule) => {
    expect(trackedConfigFindings([file])).toEqual([{ file, rule }]);
  });
});
