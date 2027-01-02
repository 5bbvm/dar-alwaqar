import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { readTarget, TargetError } from './target.ts';

const CONFIG_PATH = 'apps/api/wrangler.jsonc';
const real = readFileSync(CONFIG_PATH, 'utf8');

interface EnvBlock {
  name?: unknown;
  workers_dev?: unknown;
  preview_urls?: unknown;
  routes?: unknown;
  vars?: unknown;
  secrets?: unknown;
  [key: string]: unknown;
}

const staging = (overrides: Partial<EnvBlock> = {}, drop: string[] = []): string => {
  const env: EnvBlock = {
    name: 'dar-alwaqar-api-staging',
    workers_dev: false,
    preview_urls: false,
    routes: [],
    vars: {
      ENVIRONMENT: 'staging',
      APP_ORIGIN: 'https://staging.app.invalid',
      SERVICE_MODE: 'open',
    },
    secrets: {
      required: [
        'AUTH_THROTTLE_KEY',
        'MFA_TOTP_KEYS',
        'MFA_RECOVERY_KEYS',
        'NOTES_KEYS',
        'VAPID_PRIVATE_KEY',
      ],
    },
    ...overrides,
  };
  for (const key of drop) delete env[key];
  return JSON.stringify({
    name: 'dar-alwaqar-api',
    env: { staging: env, production: { ...env, name: 'dar-alwaqar-api-production' } },
  });
};

describe('readTarget on the repository configuration', () => {
  it('reads staging as reachable on its workers.dev address, with the blocklist enforced', () => {
    expect(readTarget(real, 'staging')).toEqual({
      environment: 'staging',
      name: 'dar-alwaqar-api-staging',
      workersDev: true,
      previewUrls: false,
      routeCount: 0,
      appOrigin: 'https://dar-alwaqar-api-staging.webapps-jo.workers.dev',
      // Either mode: closing staging for a drill must not fail this test.
      serviceMode: expect.stringMatching(/^(?:open|closed)$/),
      requiredSecrets: [
        'AUTH_THROTTLE_KEY',
        'MFA_TOTP_KEYS',
        'MFA_RECOVERY_KEYS',
        'NOTES_KEYS',
        'VAPID_PRIVATE_KEY',
      ],
      reachable: true,
      blocklistEnforced: true,
    });
  });

  it('refuses production while its origin is a placeholder, but passes the structure check', () => {
    expect(() => readTarget(real, 'production')).toThrow('placeholder');
    expect(readTarget(real, 'production', { structureOnly: true }).blocklistEnforced).toBe(true);
  });
});

describe('readTarget refusals', () => {
  it.each<[string, string, string]>([
    [
      'the top-level name',
      staging({ name: 'dar-alwaqar-api' }),
      'name must not be the top-level name',
    ],
    ['another name', staging({ name: 'other' }), 'name must be dar-alwaqar-api-staging'],
    ['a missing name', staging({}, ['name']), 'name must be declared'],
    ['a missing workers_dev', staging({}, ['workers_dev']), 'workers_dev must be declared'],
    ['a missing preview_urls', staging({}, ['preview_urls']), 'preview_urls must be declared'],
    ['preview URLs on', staging({ preview_urls: true }), 'preview_urls must be false'],
    ['missing routes', staging({}, ['routes']), 'routes must be declared as a list'],
    [
      'a staging route beside workers.dev',
      staging({
        workers_dev: true,
        routes: [{ pattern: 'open.example', custom_domain: true }],
        vars: {
          APP_ORIGIN: 'https://dar-alwaqar-api-staging.example.workers.dev',
          SERVICE_MODE: 'open',
        },
      }),
      'staging routes must be empty',
    ],
    [
      'a top-level route',
      JSON.stringify({ ...JSON.parse(staging()), route: 'open.example/*' }),
      'a top-level route is not allowed',
    ],
    ['a singular route', staging({ route: 'x.example/*' }), 'route is not allowed'],
    ['a custom domain key', staging({ custom_domain: true }), 'custom_domain is not allowed'],
    [
      'an unknown service mode',
      staging({ vars: { APP_ORIGIN: 'https://staging.app.invalid', SERVICE_MODE: 'paused' } }),
      'vars.SERVICE_MODE must be open or closed',
    ],
    ['a missing origin', staging({ vars: {} }), 'vars.APP_ORIGIN must be declared'],
    [
      'an http origin',
      staging({ vars: { APP_ORIGIN: 'http://x.example', SERVICE_MODE: 'open' } }),
      'must be an https origin',
    ],
    [
      'a path in the origin',
      staging({ vars: { APP_ORIGIN: 'https://x.example/app', SERVICE_MODE: 'open' } }),
      'must be an https origin',
    ],
    [
      'a malformed origin',
      staging({ vars: { APP_ORIGIN: 'not an origin', SERVICE_MODE: 'open' } }),
      'must be an https origin',
    ],
    ['a reachable placeholder', staging({ workers_dev: true }), 'placeholder'],
    ['a routed placeholder', staging({ routes: [{ pattern: 'x.example/*' }] }), 'placeholder'],
    [
      'a missing secret name',
      staging({ secrets: { required: ['AUTH_THROTTLE_KEY'] } }),
      'secrets.required must be exactly',
    ],
    [
      'a non-string secret name',
      staging({
        secrets: {
          required: [
            'AUTH_THROTTLE_KEY',
            'MFA_TOTP_KEYS',
            'MFA_RECOVERY_KEYS',
            'NOTES_KEYS',
            'VAPID_PRIVATE_KEY',
            1,
          ],
        },
      }),
      'secrets.required must be exactly',
    ],
    ['no secrets block', staging({}, ['secrets']), 'secrets.required must be exactly'],
    [
      'a duplicate key',
      '{"env":{"staging":{"workers_dev":false,"workers_dev":true}}}',
      'duplicate key',
    ],
    ['a missing environment', '{"env":{}}', 'env.staging is missing'],
  ])('refuses %s', (_label, text, message) => {
    expect(() => readTarget(text, 'staging')).toThrow(TargetError);
    expect(() => readTarget(text, 'staging')).toThrow(message);
  });

  it('refuses workers.dev on production', () => {
    const text = staging({
      workers_dev: true,
      vars: { APP_ORIGIN: 'https://app.example', SERVICE_MODE: 'open' },
    });
    expect(() => readTarget(text, 'production')).toThrow('production workers_dev must be false');
  });
});

describe('the origin of a workers.dev target', () => {
  const at = (origin: string): string =>
    staging({ workers_dev: true, vars: { APP_ORIGIN: origin, SERVICE_MODE: 'open' } });

  it('accepts exactly its own workers.dev address', () => {
    expect(
      readTarget(at('https://dar-alwaqar-api-staging.example.workers.dev'), 'staging').reachable,
    ).toBe(true);
  });

  it.each([
    'https://app.example',
    'https://dar-alwaqar-api-staging.workers.dev',
    'https://dar-alwaqar-api-production.example.workers.dev',
    'https://dar-alwaqar-api-staging.a.b.workers.dev',
    'https://dar-alwaqar-api-staging.example.workers.dev.example',
    'https://x.dar-alwaqar-api-staging.example.workers.dev',
    'https://dar-alwaqar-api-staging.example.workers.dev:8443',
  ])('refuses %s', (origin) => {
    expect(() => readTarget(at(origin), 'staging')).toThrow('<name>.<subdomain>.workers.dev');
  });
});

describe('reachability and the blocklist rule', () => {
  it.each([
    [{ workers_dev: false, routes: [] }, 'staging', false, false],
    [{ workers_dev: true, routes: [] }, 'staging', true, true],
    [{ workers_dev: false, routes: [{ pattern: 'a.example/*' }] }, 'production', true, true],
    [{ workers_dev: false, routes: [] }, 'production', false, true],
  ] as const)('%j on %s: reachable %s, enforced %s', (block, environment, reachable, enforced) => {
    const origin = block.workers_dev
      ? 'https://dar-alwaqar-api-staging.example.workers.dev'
      : 'https://app.example';
    const text = staging({ ...block, vars: { APP_ORIGIN: origin, SERVICE_MODE: 'open' } });
    const target = readTarget(text, environment);
    expect(target.reachable).toBe(reachable);
    expect(target.blocklistEnforced).toBe(enforced);
  });
});
