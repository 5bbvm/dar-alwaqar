// Validates the inputs of the dispatch-only workflows (T0.8a plan §3.3, §3.5). Inputs reach these
// functions through `env:` only, never through `${{ }}` inside `run:`. GitHub's own `choice` checks are
// not relied on: an API dispatch can send any string.
import { lstatSync } from 'node:fs';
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

export const DATA_ACTIONS = ['migrate', 'fix'] as const;
export type DataAction = (typeof DATA_ACTIONS)[number];

const FIX_PATH = /^apps\/api\/data-fixes\/(staging\/)?[0-9]{4}_[a-z0-9_]+\.sql$/;

export interface DataInputs {
  readonly environment: DeployEnvironment;
  readonly action: DataAction;
  /** Repository-relative; empty for `migrate`. */
  readonly fixPath: string;
}

/** `data.yml`'s inputs. `isRegularFile` checks the checkout without following links. */
export function validateDataInputs(
  input: {
    readonly ref: string;
    readonly environment: string;
    readonly confirm: string;
    readonly action: string;
    readonly fixPath: string;
  },
  isRegularFile: (path: string) => boolean = regularFile,
): DataInputs {
  if (input.ref !== MAIN) throw new InputError('data.yml runs only from main');
  if (!isDeployEnvironment(input.environment)) throw new InputError('unknown environment');
  const environment = input.environment;
  if (input.confirm !== environment) throw new InputError(`type "${environment}" to confirm`);
  if (!(DATA_ACTIONS as readonly string[]).includes(input.action)) {
    throw new InputError('unknown action');
  }
  const action = input.action as DataAction;
  if (action === 'migrate') {
    if (input.fixPath !== '') throw new InputError('migrate takes no fix path');
    return { environment, action, fixPath: '' };
  }
  const path = input.fixPath;
  if (!FIX_PATH.test(path) || path.includes('..')) {
    throw new InputError('the fix path must be apps/api/data-fixes/[staging/]NNNN_name.sql');
  }
  if (environment === 'production' && path.startsWith('apps/api/data-fixes/staging/')) {
    throw new InputError('a staging-only fix cannot run on production');
  }
  if (!isRegularFile(path)) throw new InputError('the fix file does not exist as a regular file');
  return { environment, action, fixPath: path };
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
