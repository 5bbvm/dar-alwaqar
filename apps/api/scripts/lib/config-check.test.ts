import { describe, expect, it } from 'vitest';
import {
  assetsProblems,
  CPU_MS_MAX,
  configProblems,
  crossEnvironmentProblems,
  type DeployedEnvironment,
  d1Check,
  EXPECTED_ASSETS,
  JOBS_CPU_MS_MAX,
  type JobsWorkerConfig,
  jobsWorkerProblems,
  jobsWorkerSurfaceProblems,
  LOCAL_D1_ID,
  productionExposureProblems,
  type ResolvedWorkerConfig,
  r2Check,
  stagingExposureProblems,
} from './config-check.ts';

const valid: ResolvedWorkerConfig = {
  vars: { ENVIRONMENT: 'staging', APP_ORIGIN: 'https://staging.example.com', SERVICE_MODE: 'open' },
  send_metrics: false,
  limits: { cpu_ms: 80 },
  secrets: {
    required: [
      'AUTH_THROTTLE_KEY',
      'MFA_TOTP_KEYS',
      'MFA_RECOVERY_KEYS',
      'NOTES_KEYS',
      'VAPID_PRIVATE_KEY',
    ],
  },
  ratelimits: [
    { name: 'LOGIN_IP_LIMITER', namespace_id: '1001', simple: { limit: 60, period: 60 } },
    { name: 'REPORT_IP_LIMITER', namespace_id: '1004', simple: { limit: 30, period: 60 } },
  ],
  analytics_engine_datasets: [{ binding: 'ERRORS', dataset: 'dar_alwaqar_staging_errors' }],
  triggers: { crons: ['*/5 * * * *', '30 0 * * *'] },
  observability: { enabled: true, logs: { invocation_logs: false } },
};

describe('configProblems', () => {
  it('accepts a complete environment', () => {
    expect(configProblems(valid)).toEqual([]);
  });

  it('reports every missing setting and invalid var, without values', () => {
    const problems = configProblems({ vars: { ENVIRONMENT: 'S3CRET' } });
    expect(problems).toEqual([
      'vars: Invalid configuration: ENVIRONMENT (invalid_value), APP_ORIGIN (invalid_type), SERVICE_MODE (invalid_value)',
      'send_metrics must be false',
      'limits.cpu_ms must be set (D-033)',
      'secrets.required must list AUTH_THROTTLE_KEY',
      'secrets.required must list MFA_TOTP_KEYS',
      'secrets.required must list MFA_RECOVERY_KEYS',
      'secrets.required must list NOTES_KEYS',
      'secrets.required must list VAPID_PRIVATE_KEY',
      'the LOGIN_IP_LIMITER rate limit is missing (S16)',
      'the REPORT_IP_LIMITER rate limit is missing (D-109)',
      "analytics_engine_datasets must be exactly ERRORS on the environment's own dataset (D-109)",
      'triggers.crons must be exactly the schedules of the jobs (D-107)',
      'observability.enabled must be true',
      'observability.logs.invocation_logs must be false (D-060)',
    ]);
    expect(problems.join()).not.toContain('S3CRET');
  });

  it('rejects a missing, an extra and a changed schedule', () => {
    for (const crons of [
      [],
      ['*/5 * * * *', '30 0 * * *', '* * * * *'],
      ['30 0 * * *'],
      ['0 0 * * *'],
    ]) {
      expect(configProblems({ ...valid, triggers: { crons } })).toEqual([
        'triggers.crons must be exactly the schedules of the jobs (D-107)',
      ]);
    }
  });

  it('rejects a CPU limit above the D-077 ceiling', () => {
    expect(configProblems({ ...valid, limits: { cpu_ms: CPU_MS_MAX + 1 } })).toEqual([
      'limits.cpu_ms must not exceed 300 (D-077)',
    ]);
    expect(configProblems({ ...valid, limits: { cpu_ms: CPU_MS_MAX } })).toEqual([]);
  });

  it('rejects invocation logs left on', () => {
    expect(
      configProblems({
        ...valid,
        observability: { enabled: true, logs: { invocation_logs: true } },
      }),
    ).toEqual(['observability.logs.invocation_logs must be false (D-060)']);
  });
});

describe('configProblems: the report limiter (D-109)', () => {
  it.each([
    { limit: 31, period: 60 },
    { limit: 30, period: 10 },
  ])('refuses other settings: %j', (simple) => {
    const ratelimits = (valid.ratelimits ?? []).map((entry) =>
      entry.name === 'REPORT_IP_LIMITER' ? { ...entry, simple } : entry,
    );
    expect(configProblems({ ...valid, ratelimits })).toEqual([
      'the REPORT_IP_LIMITER rate limit must be 30 a minute (D-109)',
    ]);
  });
});

describe('configProblems: the error dataset (D-109)', () => {
  it.each<[string, ResolvedWorkerConfig['analytics_engine_datasets']]>([
    ['none', []],
    ['another environment', [{ binding: 'ERRORS', dataset: 'dar_alwaqar_production_errors' }]],
    ['another binding', [{ binding: 'OTHER', dataset: 'dar_alwaqar_staging_errors' }]],
    [
      'a second dataset',
      [
        { binding: 'ERRORS', dataset: 'dar_alwaqar_staging_errors' },
        { binding: 'MORE', dataset: 'x' },
      ],
    ],
  ])('refuses %s', (_, datasets) => {
    expect(configProblems({ ...valid, analytics_engine_datasets: datasets })).toEqual([
      "analytics_engine_datasets must be exactly ERRORS on the environment's own dataset (D-109)",
    ]);
  });
});

describe('d1Check (D-072, D-093)', () => {
  const local = { binding: 'DB', database_id: LOCAL_D1_ID, migrations_dir: 'migrations' };
  const real = {
    binding: 'DB',
    database_id: 'a1b2c3d4-0000-4000-8000-000000000001',
    migrations_dir: 'migrations',
    jurisdiction: 'eu',
  };

  it('accepts the local-only binding at the top level', () => {
    expect(d1Check([local], undefined)).toEqual([]);
  });

  it('requires the top-level binding to be local-only, with the migrations folder', () => {
    expect(d1Check([{ ...real, migrations_dir: 'db' }], undefined)).toEqual([
      'DB.migrations_dir must be "migrations"',
      'the top-level DB binding is local-only and must use the all-zero ID',
    ]);
  });

  it('fails when the binding is missing, in every environment', () => {
    for (const env of [undefined, 'staging', 'production', 'preview']) {
      expect(d1Check(undefined, env)).toEqual(['the DB binding is missing (D-072)']);
      expect(d1Check([], env)).toEqual(['the DB binding is missing (D-072)']);
    }
  });

  it('requires a real ID and the eu jurisdiction in a deployed environment', () => {
    expect(d1Check([real], 'staging')).toEqual([]);
    expect(d1Check([{ ...real, database_id: real.database_id.toUpperCase() }], 'staging')).toEqual(
      [],
    );
    expect(d1Check([{ ...local, jurisdiction: 'eu' }], 'staging')).toEqual([
      'DB in staging needs its real database ID',
    ]);
    expect(d1Check([{ ...real, database_id: 'not-a-uuid' }], 'staging')).toEqual([
      'DB in staging needs its real database ID',
    ]);
    expect(
      d1Check([{ binding: 'DB', migrations_dir: 'migrations', jurisdiction: 'eu' }], 'production'),
    ).toEqual(['DB in production needs its real database ID']);
    expect(d1Check([{ ...real, jurisdiction: 'fedramp' }], 'production')).toEqual([
      'DB.jurisdiction in production must be "eu" (D-068)',
    ]);
    const { jurisdiction: _omitted, ...noJurisdiction } = real;
    expect(d1Check([noJurisdiction], 'production')).toEqual([
      'DB.jurisdiction in production must be "eu" (D-068)',
    ]);
  });
});

describe('productionExposureProblems (D-092)', () => {
  it('accepts workers.dev and preview URLs both off', () => {
    expect(
      productionExposureProblems({ ...valid, workers_dev: false, preview_urls: false }),
    ).toEqual([]);
  });

  it('fails when either is on or absent: no default is assumed', () => {
    expect(productionExposureProblems(valid)).toEqual([
      'production must set workers_dev: false (D-092)',
      'production must set preview_urls: false (D-092)',
    ]);
    expect(
      productionExposureProblems({ ...valid, workers_dev: true, preview_urls: false }),
    ).toEqual(['production must set workers_dev: false (D-092)']);
    expect(
      productionExposureProblems({ ...valid, workers_dev: false, preview_urls: true }),
    ).toEqual(['production must set preview_urls: false (D-092)']);
  });
});

describe('stagingExposureProblems (D-093)', () => {
  it('requires preview URLs off; workers.dev stays on behind Access', () => {
    expect(stagingExposureProblems({ ...valid, workers_dev: true, preview_urls: false })).toEqual(
      [],
    );
    expect(stagingExposureProblems({ ...valid, workers_dev: true })).toEqual([
      'staging must set preview_urls: false (D-093)',
    ]);
    expect(stagingExposureProblems({ ...valid, preview_urls: true })).toEqual([
      'staging must set preview_urls: false (D-093)',
    ]);
  });
});

describe('crossEnvironmentProblems (D-092, D-093)', () => {
  const STAGING_ID = 'aaaaaaaa-0000-4000-8000-000000000002';
  const PRODUCTION_ID = 'aaaaaaaa-0000-4000-8000-000000000003';
  const env = (
    name: string,
    databaseName: string,
    databaseId: string,
    namespace: string,
  ): DeployedEnvironment => ({
    ...valid,
    name,
    d1_databases: [{ binding: 'DB', database_name: databaseName, database_id: databaseId }],
    r2_buckets: [{ binding: 'ERASURE_LEDGER', bucket_name: `ledger-${namespace}` }],
    ratelimits: [
      { name: 'LOGIN_IP_LIMITER', namespace_id: namespace, simple: { limit: 60, period: 60 } },
    ],
  });
  const good = {
    'top level': env('api', 'local', LOCAL_D1_ID, '7000'),
    staging: env('api-staging', 'staging-db', STAGING_ID, '7002'),
    production: env('api-production', 'production-db', PRODUCTION_ID, '7001'),
  };

  it('accepts environments that share nothing', () => {
    expect(crossEnvironmentProblems(good)).toEqual([]);
  });

  it('refuses a shared database ID, case-insensitively, without printing it', () => {
    const problems = crossEnvironmentProblems({
      ...good,
      production: env('api-production', 'production-db', STAGING_ID.toUpperCase(), '7001'),
    });
    expect(problems).toEqual(['DB.database_id must differ: staging and production share a value']);
    expect(problems.join()).not.toMatch(/aaaaaaaa/i);
  });

  it('refuses a shared rate-limit namespace on any binding, without printing it', () => {
    const production = env('api-production', 'production-db', PRODUCTION_ID, '7001');
    const problems = crossEnvironmentProblems({
      ...good,
      production: {
        ...production,
        ratelimits: [
          ...(production.ratelimits ?? []),
          { name: 'OTHER_LIMITER', namespace_id: '7000', simple: { limit: 1, period: 60 } },
        ],
      },
    });
    expect(problems).toEqual([
      'rate-limit namespace_id must differ (account-wide, D-092): top level and production share a value',
    ]);
    expect(problems.join()).not.toContain('7000');
  });

  it('refuses a namespace repeated inside one environment', () => {
    const staging = env('api-staging', 'staging-db', STAGING_ID, '7002');
    expect(
      crossEnvironmentProblems({
        ...good,
        staging: {
          ...staging,
          ratelimits: [
            ...(staging.ratelimits ?? []),
            { name: 'OTHER_LIMITER', namespace_id: '7002', simple: { limit: 1, period: 60 } },
          ],
        },
      }),
    ).toEqual([
      'rate-limit namespace_id must differ (account-wide, D-092): staging repeats a value',
    ]);
  });

  it('refuses shared Worker and database names', () => {
    expect(
      crossEnvironmentProblems({
        ...good,
        staging: env('api-production', 'production-db', STAGING_ID, '7002'),
      }),
    ).toEqual([
      'Worker names must differ: staging and production share a value',
      'DB.database_name must differ: staging and production share a value',
    ]);
  });

  it('refuses a ledger bucket shared by two environments (D-107)', () => {
    const shared = {
      ...good,
      staging: { ...good.staging, r2_buckets: good.production.r2_buckets },
    };
    expect(crossEnvironmentProblems(shared)).toEqual([
      'R2 bucket names must differ: staging and production share a value',
    ]);
  });

  it('fails closed when an environment lacks a name, a DB binding or a rate limit', () => {
    expect(
      crossEnvironmentProblems({
        ...good,
        staging: { ...valid, d1_databases: [], ratelimits: [] },
      }),
    ).toEqual([
      'Worker names must differ: missing in staging',
      'DB.database_name must differ: missing in staging',
      'DB.database_id must differ: missing in staging',
      'R2 bucket names must differ: missing in staging',
      'rate-limit namespace_id must differ (account-wide, D-092): missing in staging',
    ]);
  });
});

describe('r2Check (D-107, D-108)', () => {
  const ledger = { binding: 'ERASURE_LEDGER', bucket_name: 'x-ledger' };
  const backups = { binding: 'BACKUPS', bucket_name: 'x-backups' };
  const eu = { jurisdiction: 'eu' };

  it('wants both buckets everywhere, and in the EU wherever they are real', () => {
    expect(r2Check([ledger, backups], undefined)).toEqual([]);
    expect(
      r2Check(
        [
          { ...ledger, ...eu },
          { ...backups, ...eu },
        ],
        'staging',
      ),
    ).toEqual([]);
    expect(r2Check([ledger, { ...backups, ...eu }], 'staging')).toEqual([
      'ERASURE_LEDGER.jurisdiction in staging must be "eu" (D-068)',
    ]);
    expect(r2Check(undefined, 'staging')).toEqual([
      'the ERASURE_LEDGER bucket is missing (D-107, D-108)',
      'the BACKUPS bucket is missing (D-107, D-108)',
    ]);
  });

  it('refuses a bucket it does not know', () => {
    expect(r2Check([ledger, backups, { binding: 'X', bucket_name: 'x' }], undefined)).toEqual([
      'the bucket X is not expected',
    ]);
  });
});

describe('assetsProblems (D-100)', () => {
  it('accepts the web app served before nothing but the API', () => {
    expect(assetsProblems({ ...EXPECTED_ASSETS, run_worker_first: ['/api/*'] })).toEqual([]);
  });

  it('requires the web app to be served', () => {
    expect(assetsProblems(undefined)).toEqual(['assets must serve the web app (D-100)']);
  });

  it('refuses another directory, another fallback, a binding or custom HTML handling', () => {
    expect(
      assetsProblems({
        directory: 'dist',
        not_found_handling: '404-page',
        run_worker_first: ['/api/*'],
        binding: 'ASSETS',
        html_handling: 'none',
      }),
    ).toEqual([
      'assets.directory must be "../web/dist"',
      'assets.not_found_handling must be "single-page-application"',
      'assets must not have a binding',
      'assets.html_handling must stay default',
    ]);
  });

  it('refuses anything but exactly /api/* reaching the Worker first', () => {
    const rule = 'assets.run_worker_first must be exactly ["/api/*"]';
    for (const run_worker_first of [undefined, true, false, [], ['/*'], ['/api/*', '/x']]) {
      expect(assetsProblems({ ...EXPECTED_ASSETS, run_worker_first })).toEqual([rule]);
    }
  });
});

describe('jobsWorkerProblems', () => {
  const bucket = { bucket_name: 'b-backups', jurisdiction: 'eu' };
  const database = {
    binding: 'DB',
    database_name: 'd',
    database_id: '11111111-1111-4111-8111-111111111111',
    migrations_dir: 'migrations',
    jurisdiction: 'eu',
  };
  const api = {
    ...valid,
    compatibility_date: '2026-11-27',
    d1_databases: [database],
    r2_buckets: [{ binding: 'BACKUPS', ...bucket }],
  };
  const jobs: JobsWorkerConfig = {
    vars: { ENVIRONMENT: 'staging', SERVICE_MODE: 'open', BACKUP_RECIPIENT: 'unset' },
    compatibility_date: '2026-11-27',
    workers_dev: false,
    preview_urls: false,
    routes: [],
    send_metrics: false,
    limits: { cpu_ms: 300 },
    triggers: { crons: ['0 0 * * *'] },
    observability: { enabled: true, logs: { invocation_logs: false } },
    d1_databases: [database],
    r2_buckets: [{ binding: 'BACKUPS', ...bucket }],
  };
  const problems = (change: Partial<JobsWorkerConfig>) =>
    jobsWorkerProblems({ ...jobs, ...change }, api, 'staging');

  it('accepts the expected configuration', () => {
    expect(problems({})).toEqual([]);
  });

  it.each<[string, Partial<JobsWorkerConfig>, string]>([
    ['a closed API', { vars: { ...jobs.vars, SERVICE_MODE: 'closed' } }, 'vars.SERVICE_MODE'],
    ['another environment', { vars: { ...jobs.vars, ENVIRONMENT: 'production' } }, 'ENVIRONMENT'],
    ['an invalid key', { vars: { ...jobs.vars, BACKUP_RECIPIENT: 'S3CRET' } }, 'BACKUP_RECIPIENT'],
    ['another date', { compatibility_date: '2026-01-01' }, 'compatibility_date'],
    ['workers.dev', { workers_dev: true }, 'workers_dev'],
    ['preview URLs', { preview_urls: undefined }, 'preview_urls'],
    ['a route', { routes: ['x.example/*'] }, 'routes'],
    ['assets', { assets: { directory: 'x' } }, 'assets'],
    ['a secret', { secrets: { required: ['MFA_TOTP_KEYS'] } }, 'secret'],
    ['a rate limit', { ratelimits: valid.ratelimits }, 'rate limit'],
    ['telemetry', { send_metrics: undefined }, 'send_metrics'],
    ['too much CPU', { limits: { cpu_ms: JOBS_CPU_MS_MAX + 1 } }, 'cpu_ms'],
    ['no CPU limit', { limits: undefined }, 'cpu_ms'],
    ['another schedule', { triggers: { crons: ['30 0 * * *'] } }, 'triggers.crons'],
    ['no logs', { observability: undefined }, 'observability.enabled'],
    ['the ledger', { r2_buckets: [{ binding: 'ERASURE_LEDGER', ...bucket }] }, 'ERASURE_LEDGER'],
    [
      'another bucket',
      { r2_buckets: [{ binding: 'BACKUPS', bucket_name: 'other', jurisdiction: 'eu' }] },
      "BACKUPS must be the API's",
    ],
    [
      'another database',
      { d1_databases: [{ ...database, database_id: '22222222-2222-4222-8222-222222222222' }] },
      "DB must be the API's",
    ],
    ['a second database', { d1_databases: [database, { binding: 'X' }] }, 'its only database'],
  ])('refuses %s', (_, change, message) => {
    const found = problems(change).join('\n');
    expect(found).toContain(message);
    expect(found).not.toContain('S3CRET');
  });
});

describe('jobsWorkerSurfaceProblems (D-108: DB and BACKUPS only)', () => {
  // The shape wrangler 4.169 resolves wrangler.jobs.jsonc to, with its filled-in empty defaults.
  const resolved: Record<string, unknown> = {
    configPath: 'wrangler.jobs.jsonc',
    topLevelName: 'dar-alwaqar-jobs',
    definedEnvironments: ['staging', 'production'],
    targetEnvironment: 'staging',
    name: 'dar-alwaqar-jobs-staging',
    main: 'C:\\repo\\apps\\api\\src\\jobs.ts',
    compatibility_date: '2026-11-27',
    compatibility_flags: [],
    jsx_factory: 'React.createElement',
    jsx_fragment: 'React.Fragment',
    send_metrics: false,
    minify: true,
    workers_dev: false,
    preview_urls: false,
    routes: [],
    limits: { cpu_ms: 300 },
    triggers: { crons: ['0 0 * * *'] },
    build: { watch_dir: './src', command: undefined, cwd: undefined },
    observability: { enabled: true, head_sampling_rate: 1, logs: { invocation_logs: false } },
    vars: { ENVIRONMENT: 'staging', SERVICE_MODE: 'open', BACKUP_RECIPIENT: 'unset' },
    d1_databases: [{ binding: 'DB' }],
    r2_buckets: [{ binding: 'BACKUPS' }],
    durable_objects: { bindings: [] },
    queues: { producers: [], consumers: [] },
    logfwdr: { bindings: [] },
    kv_namespaces: [],
    services: [],
    tail_consumers: [],
    logpush: undefined,
    python_modules: { exclude: ['**/*.pyc'] },
    dev: { ip: '127.0.0.1' },
  };
  const problems = (change: Record<string, unknown>) =>
    jobsWorkerSurfaceProblems({ ...resolved, ...change });

  it('accepts the resolved configuration with its empty defaults', () => {
    expect(problems({})).toEqual([]);
  });

  it.each<[string, Record<string, unknown>, string]>([
    ['a KV namespace', { kv_namespaces: [{ binding: 'KV', id: 'x' }] }, 'kv_namespaces'],
    ['a service binding', { services: [{ binding: 'API', service: 'api' }] }, 'services'],
    ['an email binding', { send_email: [{ name: 'MAIL' }] }, 'send_email'],
    ['a queue', { queues: { producers: [{ binding: 'Q', queue: 'q' }], consumers: [] } }, 'queues'],
    ['a dataset', { analytics_engine_datasets: [{ binding: 'AE' }] }, 'analytics_engine_datasets'],
    ['a tail consumer', { tail_consumers: [{ service: 'tail' }] }, 'tail_consumers'],
    ['Logpush', { logpush: true }, 'logpush'],
    ['a compatibility flag', { compatibility_flags: ['nodejs_compat'] }, 'compatibility_flags'],
    ['a Durable Object', { durable_objects: { bindings: [{ name: 'D' }] } }, 'durable_objects'],
    ['an unknown key', { browser: { binding: 'B' } }, 'browser'],
    ['another variable', { vars: { ...(resolved['vars'] as object), EXTRA: 'x' } }, 'vars must be'],
    [
      'a missing variable',
      { vars: { ENVIRONMENT: 'staging', SERVICE_MODE: 'open' } },
      'vars must be',
    ],
    ['the API entry', { main: '/repo/apps/api/src/index.ts' }, 'main must be'],
    ['a build command', { build: { watch_dir: './src', command: 'x' } }, 'build may'],
    [
      'traces',
      {
        observability: {
          enabled: true,
          logs: { invocation_logs: false },
          traces: { enabled: true },
        },
      },
      'traces',
    ],
    [
      'a log destination',
      { observability: { enabled: true, logs: { invocation_logs: false, destinations: ['x'] } } },
      'observability.logs.destinations',
    ],
  ])('refuses %s', (_, change, message) => {
    const found = problems(change).join('\n');
    expect(found).toContain(message);
    expect(found).not.toContain('nodejs_compat');
  });
});
