// The daily cleanup of the inbox (T3.1, D-119, D-139): a notice is kept for six months.
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { DAILY } from '../../../platform/jobs/schedules.ts';
import { createNotificationsRepository } from '../repository.ts';

/** Six months, by the longest: nothing goes early. */
export const KEPT_MS = 184 * 86_400_000;
/** At most 20,000 notices a day: about what the center writes in two months. */
export const CLEANUP_ROWS = 1_000;
export const CLEANUP_ROUNDS = 20;

export function createNotificationsCleanup(
  deps: Pick<AppDeps, 'db'>,
  limits: { readonly rows: number; readonly rounds: number } = {
    rows: CLEANUP_ROWS,
    rounds: CLEANUP_ROUNDS,
  },
): ScheduledJob {
  const repo = createNotificationsRepository(deps.db);
  return {
    name: 'notifications.cleanup',
    schedule: DAILY,
    // After a restore nothing may change before the erasures are repeated.
    runsWhenClosed: false,
    async run(scope, now) {
      let notices = 0;
      let complete = false;
      for (let round = 0; round < limits.rounds && !complete; round += 1) {
        const [deleted = 0] = await repo.commit([repo.deleteBefore(now - KEPT_MS, limits.rows)]);
        notices += deleted;
        complete = deleted < limits.rows;
      }
      scope.logger[complete ? 'info' : 'warn']({
        event: 'notifications.cleaned',
        notices,
        complete,
      });
    },
  };
}
