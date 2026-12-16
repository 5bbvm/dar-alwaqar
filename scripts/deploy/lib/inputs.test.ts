import { describe, expect, it } from 'vitest';
import {
  ciSucceeded,
  InputError,
  validateDataInputs,
  validateDeployInputs,
  type WorkflowRun,
} from './inputs.ts';

const MAIN = 'refs/heads/main';

describe('validateDeployInputs', () => {
  it.each([
    ['deploy', 'production'],
    ['rollback', 'production'],
    ['staging-proofs', 'staging'],
  ])('accepts %s confirmed with %s', (action, confirm) => {
    expect(validateDeployInputs({ ref: MAIN, action, confirm })).toBe(action);
  });

  it.each([
    [
      'another branch',
      { ref: 'refs/heads/x', action: 'deploy', confirm: 'production' },
      'only from main',
    ],
    [
      'an unknown action',
      { ref: MAIN, action: 'destroy', confirm: 'production' },
      'unknown action',
    ],
    ['a missing confirmation', { ref: MAIN, action: 'deploy', confirm: '' }, 'type "production"'],
    [
      'the wrong word',
      { ref: MAIN, action: 'rollback', confirm: 'Production' },
      'type "production"',
    ],
    [
      'production for the proofs',
      { ref: MAIN, action: 'staging-proofs', confirm: 'production' },
      'type "staging"',
    ],
  ])('refuses %s', (_label, input, message) => {
    expect(() => validateDeployInputs(input)).toThrow(InputError);
    expect(() => validateDeployInputs(input)).toThrow(message);
  });
});

describe('validateDataInputs', () => {
  const exists = (): boolean => true;
  const base = {
    ref: MAIN,
    environment: 'staging',
    confirm: 'staging',
    action: 'migrate',
    fixPath: '',
  };

  it('accepts a migration', () => {
    expect(validateDataInputs(base, exists)).toEqual({
      environment: 'staging',
      action: 'migrate',
      fixPath: '',
    });
  });

  it.each([
    'apps/api/data-fixes/0001_fix_x.sql',
    'apps/api/data-fixes/staging/0002_seed_target.sql',
  ])('accepts the fix %s on staging', (fixPath) => {
    expect(validateDataInputs({ ...base, action: 'fix', fixPath }, exists).fixPath).toBe(fixPath);
  });

  it('accepts a production fix outside staging/', () => {
    const input = {
      ...base,
      environment: 'production',
      confirm: 'production',
      action: 'fix',
      fixPath: 'apps/api/data-fixes/0001_x.sql',
    };
    expect(validateDataInputs(input, exists).environment).toBe('production');
  });

  it.each([
    ['another branch', { ref: 'refs/heads/x' }, 'only from main'],
    ['an unknown environment', { environment: 'dev', confirm: 'dev' }, 'unknown environment'],
    ['a wrong confirmation', { confirm: 'production' }, 'type "staging"'],
    ['an unknown action', { action: 'drop' }, 'unknown action'],
    ['a path with migrate', { fixPath: 'apps/api/data-fixes/0001_x.sql' }, 'takes no fix path'],
    [
      'traversal',
      { action: 'fix', fixPath: 'apps/api/data-fixes/../migrations/0001_x.sql' },
      'must be apps/api/data-fixes',
    ],
    [
      'an absolute path',
      { action: 'fix', fixPath: '/etc/0001_x.sql' },
      'must be apps/api/data-fixes',
    ],
    [
      'another folder',
      { action: 'fix', fixPath: 'apps/api/migrations/0001_x.sql' },
      'must be apps/api/data-fixes',
    ],
    [
      'a nested folder',
      { action: 'fix', fixPath: 'apps/api/data-fixes/a/0001_x.sql' },
      'must be apps/api/data-fixes',
    ],
    ['an empty path', { action: 'fix', fixPath: '' }, 'must be apps/api/data-fixes'],
    [
      'a staging fix on production',
      {
        environment: 'production',
        confirm: 'production',
        action: 'fix',
        fixPath: 'apps/api/data-fixes/staging/0001_x.sql',
      },
      'cannot run on production',
    ],
  ])('refuses %s', (_label, overrides, message) => {
    expect(() => validateDataInputs({ ...base, ...overrides }, exists)).toThrow(message);
  });

  it('refuses a missing file or a link (the default check uses lstat)', () => {
    expect(() =>
      validateDataInputs({
        ...base,
        action: 'fix',
        fixPath: 'apps/api/data-fixes/9999_missing.sql',
      }),
    ).toThrow('does not exist as a regular file');
  });
});

describe('ciSucceeded', () => {
  const SHA = 'a'.repeat(40);
  const run: WorkflowRun = {
    head_sha: SHA,
    head_branch: 'main',
    event: 'push',
    status: 'completed',
    conclusion: 'success',
    path: '.github/workflows/ci.yml',
  };

  it('accepts a successful push run of ci.yml on main for the commit', () => {
    expect(ciSucceeded([run], SHA)).toBe(true);
    expect(ciSucceeded([{ ...run, path: '.github/workflows/ci.yml@refs/heads/main' }], SHA)).toBe(
      true,
    );
  });

  it.each<[string, Partial<WorkflowRun>]>([
    ['another commit', { head_sha: 'b'.repeat(40) }],
    ['another branch', { head_branch: 'x' }],
    ['a pull request run', { event: 'pull_request' }],
    ['a failure', { conclusion: 'failure' }],
    ['a run in progress', { status: 'in_progress', conclusion: null }],
    ['another workflow', { path: '.github/workflows/deploy.yml' }],
  ])('refuses %s', (_label, change) => {
    expect(ciSucceeded([{ ...run, ...change }], SHA)).toBe(false);
  });

  it('refuses no runs', () => {
    expect(ciSucceeded([], SHA)).toBe(false);
  });
});
