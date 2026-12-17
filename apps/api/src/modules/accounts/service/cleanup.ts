// The daily cleanup of expired sessions and idle login-throttle rows (T0.8d, D-107). Sign-in already
// removes a few in its own batch; this finds the rest when nobody signs in, and after a flood of
// unknown login codes. It removes exactly what sign-in would (the repository's one statement).
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { DAILY } from '../../../platform/jobs/schedules.ts';
import { createAccountsRepository } from '../repository.ts';

/** Rows of each table per round, and rounds per run: at most 50,000 rows of each table a day. */
export const CLEANUP_ROWS = 1_000;
export const CLEANUP_ROUNDS = 50;

export interface CleanupLimits {
  readonly rows: number;
  readonly rounds: number;
}

export function createAccountsCleanup(
  deps: Pick<AppDeps, 'db'>,
  limits: CleanupLimits = { rows: CLEANUP_ROWS, rounds: CLEANUP_ROUNDS },
): ScheduledJob {
  const repo = createAccountsRepository(deps.db);
  return {
    name: 'accounts.cleanup',
    schedule: DAILY,
    // Only deletes rows that could not be used anyway, and reads nothing: harmless while closed, but
    // after a restore nothing may change before the erasures are repeated.
    runsWhenClosed: false,
    async run(scope, now) {
      let sessions = 0;
      let throttleRows = 0;
      let complete = false;
      for (let round = 0; round < limits.rounds && !complete; round += 1) {
        const [ended = 0, idle = 0] = await repo.commit(repo.housekeeping(now, limits.rows));
        sessions += ended;
        throttleRows += idle;
        complete = ended < limits.rows && idle < limits.rows;
      }
      scope.logger.info({ event: 'accounts.cleaned', sessions, throttleRows, complete });
    },
  };
}
