// Validates the inputs of the dispatch-only workflows (T0.8a plan §3.3, §3.5). Inputs reach these
// functions through `env:` only, never through `${{ }}` inside `run:`. GitHub's own `choice` checks are
// not relied on: an API dispatch can send any string.
import { lstatSync, readdirSync } from 'node:fs';
import { migrationNames } from './artifact.ts';
import { type DeployEnvironment, isDeployEnvironment } from './target.ts';

export class InputError extends Error {
  override readonly name = 'InputError';
}

const MAIN = 'refs/heads/main';

export const DEPLOY_ACTIONS = ['deploy', 'rollback', 'staging-proofs'] as const;
export type DeployAction = (typeof DEPLOY_ACTIONS)[number];

/** `deploy.yml`'s inputs; returns the action. */
export function validateDeployInputs(input: {
  readonly ref: string;
  readonly action: string;
  readonly confirm: string;
}): DeployAction {
  if (input.ref !== MAIN) throw new InputError('deploy.yml runs only from main');
  if (!(DEPLOY_ACTIONS as readonly string[]).includes(input.action)) {
    throw new InputError('unknown action');
  }
  const action = input.action as DeployAction;
  const word = action === 'staging-proofs' ? 'staging' : 'production';
  if (input.confirm !== word) throw new InputError(`type "${word}" to confirm`);
  return action;
}

export const DATA_ACTIONS = ['migrate', 'fix', 'time-travel'] as const;
export type DataAction = (typeof DATA_ACTIONS)[number];

const FIX_PATH = /^apps\/api\/data-fixes\/((staging|closed)\/)?[0-9]{4}_[a-z0-9_]+\.sql$/;
/** Fixes for a closed service only: data.yml refuses them unless the checkout says closed (D-110). */
const CLOSED_FIXES = 'apps/api/data-fixes/closed/';
const UP_TO = /^[0-9]{4}$/;
/** A D1 Time Travel bookmark, as `d1 time-travel info` prints it (D-110). */
const BOOKMARK = /^[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{8}-[0-9a-f]{32}$/;
/** A whole-second UTC time; D1 keeps 30 days of history. */
const TIMESTAMP = /^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z$/;
const TIME_TRAVEL_WINDOW_MS = 30 * 24 * 60 * 60 * 1000;

export interface DataInputs {
  readonly environment: DeployEnvironment;
  readonly action: DataAction;
  /** Repository-relative; empty unless `fix`. */
  readonly fixPath: string;
  /** For `migrate`: apply only the migrations numbered up to this one (D-110); empty for all. */
  readonly upTo: string;
  /** For `time-travel`: what the restore point is, and the point itself; both empty otherwise. */
  readonly restoreKind: '' | 'bookmark' | 'timestamp';
  readonly restorePoint: string;
  /** The action runs only while the live service and the checkout are closed (D-107, D-110). */
  readonly needsClosed: boolean;
}

/** `data.yml`'s inputs. `isRegularFile` checks the checkout without following links. */
export function validateDataInputs(
  input: {
    readonly ref: string;
    readonly environment: string;
    readonly confirm: string;
    readonly action: string;
    readonly fixPath: string;
    readonly upTo?: string;
    readonly restorePoint?: string;
  },
  isRegularFile: (path: string) => boolean = regularFile,
  migrationFiles: () => readonly string[] = () => readdirSync('apps/api/migrations'),
  now: number = Date.now(),
): DataInputs {
  if (input.ref !== MAIN) throw new InputError('data.yml runs only from main');
  if (!isDeployEnvironment(input.environment)) throw new InputError('unknown environment');
  const environment = input.environment;
  if (input.confirm !== environment) throw new InputError(`type "${environment}" to confirm`);
  if (!(DATA_ACTIONS as readonly string[]).includes(input.action)) {
    throw new InputError('unknown action');
  }
  const action = input.action as DataAction;
  const upTo = input.upTo ?? '';
  const restorePoint = input.restorePoint ?? '';
  const none = {
    fixPath: '',
    upTo: '',
    restoreKind: '',
    restorePoint: '',
    needsClosed: false,
  } as const;
  if (action !== 'fix' && input.fixPath !== '') throw new InputError(`${action} takes no fix path`);
  if (action !== 'migrate' && upTo !== '') throw new InputError(`${action} takes no migration`);
  if (action !== 'time-travel' && restorePoint !== '') {
    throw new InputError(`${action} takes no restore point`);
  }
  if (action === 'migrate') {
    if (upTo === '') return { ...none, environment, action };
    if (!UP_TO.test(upTo)) throw new InputError('the migration must be its four-digit number');
    if (!migrationNames(migrationFiles()).some((name) => name.startsWith(`${upTo}_`))) {
      throw new InputError(`no migration ${upTo} in this checkout`);
    }
    return { ...none, environment, action, upTo, needsClosed: true };
  }
  if (action === 'time-travel') {
    if (BOOKMARK.test(restorePoint)) {
      return {
        ...none,
        environment,
        action,
        restoreKind: 'bookmark',
        restorePoint,
        needsClosed: true,
      };
    }
    if (!TIMESTAMP.test(restorePoint)) {
      throw new InputError(
        'the restore point must be a bookmark or a UTC time like 2027-01-31T14:05:00Z',
      );
    }
    const at = Date.parse(restorePoint);
    if (Number.isNaN(at) || new Date(at).toISOString() !== restorePoint.replace('Z', '.000Z')) {
      throw new InputError('the restore time is not a real time');
    }
    if (at >= now) throw new InputError('the restore time is in the future');
    if (at <= now - TIME_TRAVEL_WINDOW_MS) {
      throw new InputError('the restore time is older than the 30 days Time Travel keeps');
    }
    return {
      ...none,
      environment,
      action,
      restoreKind: 'timestamp',
      restorePoint,
      needsClosed: true,
    };
  }
  const path = input.fixPath;
  if (!FIX_PATH.test(path) || path.includes('..')) {
    throw new InputError(
      'the fix path must be apps/api/data-fixes/[staging/|closed/]NNNN_name.sql',
    );
  }
  if (environment === 'production' && path.startsWith('apps/api/data-fixes/staging/')) {
    throw new InputError('a staging-only fix cannot run on production');
  }
  if (!isRegularFile(path)) throw new InputError('the fix file does not exist as a regular file');
  return {
    ...none,
    environment,
    action,
    fixPath: path,
    needsClosed: path.startsWith(CLOSED_FIXES),
  };
}

function regularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

export interface WorkflowRun {
  readonly head_sha: string;
  readonly head_branch: string | null;
  readonly event: string;
  readonly status: string;
  readonly conclusion: string | null;
  readonly path: string;
}

/** Whether `ci.yml` succeeded on a push to main for exactly `sha` (T0.8a plan §3.3). */
export function ciSucceeded(runs: readonly WorkflowRun[], sha: string): boolean {
  return runs.some(
    (run) =>
      run.head_sha === sha &&
      run.head_branch === 'main' &&
      run.event === 'push' &&
      run.path.split('@')[0] === '.github/workflows/ci.yml' &&
      run.status === 'completed' &&
      run.conclusion === 'success',
  );
}
