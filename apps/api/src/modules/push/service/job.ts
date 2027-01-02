// Every five minutes (T3.2): what could not be sent at once, and the evaluations, whose notices wait ten minutes.
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import { EXPIRES_AFTER_MS } from '../model.ts';
import { createPushRepository } from '../repository.ts';
import { deliverDue } from './deliver.ts';

export function createPushJob(deps: Pick<AppDeps, 'db' | 'push' | 'errors'>): ScheduledJob {
  const repo = createPushRepository(deps.db);
  return {
    name: 'push.deliver',
    schedule: EVERY_FIVE_MINUTES,
    // A restored copy has old addresses, perhaps of people who were erased since.
    runsWhenClosed: false,
    async run(scope) {
      await repo.commit([repo.expire(Date.now() - EXPIRES_AFTER_MS)]);
      await deliverDue(deps, scope);
    },
  };
}
