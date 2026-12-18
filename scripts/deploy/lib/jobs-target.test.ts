import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readJobsTarget } from './jobs-target.ts';
import { readTarget, TargetError } from './target.ts';

const real = readFileSync('apps/api/wrangler.jobs.jsonc', 'utf8');
const KEY = `age1${'q'.repeat(58)}`;
const OPEN = { serviceMode: 'open' } as const;

const config = (
  overrides: Record<string, unknown> = {},
  drop: string[] = [],
  top: Record<string, unknown> = {},
): string => {
  const env: Record<string, unknown> = {
    name: 'dar-alwaqar-jobs-staging',
    workers_dev: false,
    preview_urls: false,
    routes: [],
    vars: { ENVIRONMENT: 'staging', SERVICE_MODE: 'open', BACKUP_RECIPIENT: KEY },
    ...overrides,
  };
  for (const key of drop) delete env[key];
  const production = { ...env, name: 'dar-alwaqar-jobs-production' };
  return JSON.stringify({ main: 'src/jobs.ts', ...top, env: { staging: env, production } });
};

describe('readJobsTarget', () => {
  it.each(['staging', 'production'] as const)('reads the repository configuration: %s', (env) => {
    const api = readTarget(readFileSync('apps/api/wrangler.jsonc', 'utf8'), env, {
      structureOnly: true,
    });
    expect(readJobsTarget(real, env, api, { structureOnly: true })).toMatchObject({
      name: `dar-alwaqar-jobs-${env}`,
      serviceMode: api.serviceMode,
    });
  });

  it('refuses a production deploy without a backup key, but not a staging one', () => {
    const unset = config({
      vars: { ENVIRONMENT: 'x', SERVICE_MODE: 'open', BACKUP_RECIPIENT: 'unset' },
    });
    expect(() => readJobsTarget(unset, 'production', OPEN)).toThrow('is unset');
    expect(readJobsTarget(unset, 'staging', OPEN).hasRecipient).toBe(false);
    expect(readJobsTarget(config(), 'production', OPEN).hasRecipient).toBe(true);
  });

  it.each<[string, string, string]>([
    ['another name', config({ name: 'dar-alwaqar-jobs' }), 'name must be'],
    ['workers.dev', config({ workers_dev: true }), 'workers_dev must be false'],
    ['an undeclared workers_dev', config({}, ['workers_dev']), 'workers_dev must be false'],
    ['preview URLs', config({ preview_urls: true }), 'preview_urls must be false'],
    ['a route', config({ routes: ['x.example/*'] }), 'routes must be empty'],
    ['undeclared routes', config({}, ['routes']), 'routes must be empty'],
    ['a secret', config({ secrets: { required: ['X'] } }), 'secrets is not allowed'],
    ['inherited assets', config({}, [], { assets: {} }), 'assets is not allowed'],
    [
      'another mode than the API',
      config({ vars: { ENVIRONMENT: 'x', SERVICE_MODE: 'closed', BACKUP_RECIPIENT: KEY } }),
      'close and open together',
    ],
    [
      'a malformed key',
      config({ vars: { ENVIRONMENT: 'x', SERVICE_MODE: 'open', BACKUP_RECIPIENT: 'age1x' } }),
      'must be an age public key',
    ],
    ['a service binding', config({ services: [{ binding: 'API' }] }), 'not allowed: services'],
    [
      'a tail consumer',
      config({ tail_consumers: [{ service: 't' }] }),
      'not allowed: tail_consumers',
    ],
    ['top-level Logpush', config({}, [], { logpush: true }), 'not allowed: logpush'],
    ['another entry point', config({}, [], { main: 'src/index.ts' }), 'main must be src/jobs.ts'],
    [
      'another variable',
      config({
        vars: { ENVIRONMENT: 'x', SERVICE_MODE: 'open', BACKUP_RECIPIENT: KEY, EXTRA: 'x' },
      }),
      'vars must be exactly',
    ],
    ['a missing environment', '{}', 'env.staging is missing'],
    ['broken JSON', '{', 'does not parse'],
  ])('refuses %s', (_, text, message) => {
    expect(() => readJobsTarget(text, 'staging', OPEN)).toThrow(TargetError);
    expect(() => readJobsTarget(text, 'staging', OPEN)).toThrow(message);
  });
});
