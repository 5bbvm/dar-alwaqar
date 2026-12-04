import { describe, expect, it } from 'vitest';
import { configProblems, type ResolvedWorkerConfig } from './config-check.ts';

const valid: ResolvedWorkerConfig = {
  vars: { ENVIRONMENT: 'staging' },
  send_metrics: false,
  limits: { cpu_ms: 50 },
  observability: { enabled: true, logs: { invocation_logs: false } },
};

describe('configProblems', () => {
  it('accepts a complete environment', () => {
    expect(configProblems(valid)).toEqual([]);
  });

  it('reports every missing setting and invalid var, without values', () => {
    const problems = configProblems({ vars: { ENVIRONMENT: 'S3CRET' } });
    expect(problems).toEqual([
      'vars: Invalid configuration: ENVIRONMENT (invalid_value)',
      'send_metrics must be false',
      'limits.cpu_ms must be set (D-033)',
      'observability.enabled must be true',
      'observability.logs.invocation_logs must be false (D-060)',
    ]);
    expect(problems.join()).not.toContain('S3CRET');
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
