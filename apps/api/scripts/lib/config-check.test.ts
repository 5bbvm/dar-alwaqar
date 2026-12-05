import { describe, expect, it } from 'vitest';
import {
  CPU_MS_MAX,
  configProblems,
  d1Check,
  LOCAL_D1_ID,
  PARKED_D1_ENVIRONMENTS,
  type ResolvedWorkerConfig,
} from './config-check.ts';

const valid: ResolvedWorkerConfig = {
  vars: { ENVIRONMENT: 'staging', APP_ORIGIN: 'https://staging.example.com' },
  send_metrics: false,
  limits: { cpu_ms: 80 },
  secrets: { required: ['AUTH_THROTTLE_KEY', 'MFA_TOTP_KEYS', 'MFA_RECOVERY_KEYS'] },
  ratelimits: [
    { name: 'LOGIN_IP_LIMITER', namespace_id: '1001', simple: { limit: 60, period: 60 } },
  ],
  observability: { enabled: true, logs: { invocation_logs: false } },
};

describe('configProblems', () => {
  it('accepts a complete environment', () => {
    expect(configProblems(valid)).toEqual([]);
  });

  it('reports every missing setting and invalid var, without values', () => {
    const problems = configProblems({ vars: { ENVIRONMENT: 'S3CRET' } });
    expect(problems).toEqual([
      'vars: Invalid configuration: ENVIRONMENT (invalid_value), APP_ORIGIN (invalid_type)',
      'send_metrics must be false',
      'limits.cpu_ms must be set (D-033)',
      'secrets.required must list AUTH_THROTTLE_KEY',
      'secrets.required must list MFA_TOTP_KEYS',
      'secrets.required must list MFA_RECOVERY_KEYS',
      'the LOGIN_IP_LIMITER rate limit is missing (S16)',
      'observability.enabled must be true',
      'observability.logs.invocation_logs must be false (D-060)',
    ]);
    expect(problems.join()).not.toContain('S3CRET');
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

describe('d1Check (D-072)', () => {
  const local = { binding: 'DB', database_id: LOCAL_D1_ID, migrations_dir: 'migrations' };
  const real = {
    binding: 'DB',
    database_id: 'a1b2c3d4-0000-4000-8000-000000000001',
    migrations_dir: 'migrations',
  };

  it('accepts the local-only binding at the top level', () => {
    expect(d1Check([local], undefined)).toEqual({ problems: [], notices: [] });
  });

  it('requires the top-level binding to be local-only, with the migrations folder', () => {
    expect(d1Check([{ ...real, migrations_dir: 'db' }], undefined).problems).toEqual([
      'DB.migrations_dir must be "migrations"',
      'the top-level DB binding is local-only and must use the all-zero ID',
    ]);
    expect(d1Check(undefined, undefined).problems).toEqual(['the DB binding is missing (D-072)']);
  });

  it('parks staging and production until their IDs exist, with a notice', () => {
    for (const env of PARKED_D1_ENVIRONMENTS) {
      expect(d1Check([], env)).toEqual({
        problems: [],
        notices: ['the DB binding is parked until the database IDs exist'],
      });
    }
    expect(d1Check([], 'preview').problems).toEqual(['the DB binding is missing (D-072)']);
  });

  it('requires a real ID in a deployed environment', () => {
    expect(d1Check([real], 'staging')).toEqual({ problems: [], notices: [] });
    expect(d1Check([local], 'staging').problems).toEqual([
      'DB in staging needs its real database ID',
    ]);
    expect(
      d1Check([{ binding: 'DB', migrations_dir: 'migrations' }], 'production').problems,
    ).toEqual(['DB in production needs its real database ID']);
  });
});
