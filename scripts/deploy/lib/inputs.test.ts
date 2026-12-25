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
      upTo: '',
      restoreKind: '',
      restorePoint: '',
      needsClosed: false,
    });
  });

  const files = () => ['README.md', '0001_a.sql', '0002_b.sql', 'migrations.lock.json'];
  const NOW = Date.parse('2027-02-01T00:00:00Z');
  const BOOKMARK = '00000085-0000024c-00004c6d-8e61117bf38d7adb71b934ebbf891683';

  it('accepts a migration up to a known number, which needs the service closed', () => {
    expect(validateDataInputs({ ...base, upTo: '0001' }, exists, files)).toMatchObject({
      action: 'migrate',
      upTo: '0001',
      needsClosed: true,
    });
  });

  it.each([
    ['a bookmark', BOOKMARK, 'bookmark'],
    ['a time within 30 days', '2027-01-31T14:05:00Z', 'timestamp'],
  ])('accepts a Time Travel restore to %s, which needs the service closed', (_l, point, kind) => {
    const input = { ...base, action: 'time-travel', restorePoint: point };
    expect(validateDataInputs(input, exists, files, NOW)).toEqual({
      environment: 'staging',
      action: 'time-travel',
      fixPath: '',
      upTo: '',
      restoreKind: kind,
      restorePoint: point,
      needsClosed: true,
    });
  });

  it.each([
    ['an unknown migration', { upTo: '0003' }, 'no migration 0003'],
    ['a migration name', { upTo: '0001_a' }, 'four-digit number'],
    ['a migration with a fix', { action: 'fix', upTo: '0001' }, 'fix takes no migration'],
    ['a restore point with migrate', { restorePoint: BOOKMARK }, 'migrate takes no restore point'],
    [
      'a fix path with time-travel',
      { action: 'time-travel', restorePoint: BOOKMARK, fixPath: 'apps/api/data-fixes/0001_x.sql' },
      'time-travel takes no fix path',
    ],
    ['no restore point', { action: 'time-travel' }, 'a bookmark or a UTC time'],
    ['a shell word', { action: 'time-travel', restorePoint: '$(id)' }, 'a bookmark or a UTC time'],
    [
      'a bookmark with a newline',
      { action: 'time-travel', restorePoint: `${BOOKMARK}\n` },
      'a bookmark or a UTC time',
    ],
    [
      'an offset time',
      { action: 'time-travel', restorePoint: '2027-01-31T14:05:00+03:00' },
      'UTC time',
    ],
    [
      'an impossible date',
      { action: 'time-travel', restorePoint: '2027-01-32T00:00:00Z' },
      'not a real time',
    ],
    [
      'a future time',
      { action: 'time-travel', restorePoint: '2027-02-01T00:00:01Z' },
      'in the future',
    ],
    [
      'a time past the 30 days',
      { action: 'time-travel', restorePoint: '2027-01-02T00:00:00Z' },
      'older than the 30 days',
    ],
  ])('refuses %s', (_label, overrides, message) => {
    expect(() => validateDataInputs({ ...base, ...overrides }, exists, files, NOW)).toThrow(
      message,
    );
  });

  it.each([
    'apps/api/data-fixes/0001_fix_x.sql',
    'apps/api/data-fixes/staging/0002_seed_target.sql',
  ])('accepts the fix %s on staging', (fixPath) => {
    expect(validateDataInputs({ ...base, action: 'fix', fixPath }, exists).fixPath).toBe(fixPath);
  });

  it('needs the service closed for a fix under closed/, and only there', () => {
    const fix = (fixPath: string) =>
      validateDataInputs({ ...base, action: 'fix', fixPath }, exists);
    expect(fix('apps/api/data-fixes/closed/0001_reset.sql').needsClosed).toBe(true);
    expect(fix('apps/api/data-fixes/0001_reset.sql').needsClosed).toBe(false);
    expect(fix('apps/api/data-fixes/staging/0001_reset.sql').needsClosed).toBe(false);
    expect(() => fix('apps/api/data-fixes/closed/x/0001_reset.sql')).toThrow(
      'must be apps/api/data-fixes',
    );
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
