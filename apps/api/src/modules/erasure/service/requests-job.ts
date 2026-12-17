// The job that carries out the account holder's requests (T0.8d, D-107), every five minutes.
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import type { ObjectStore } from '../../../platform/storage/object-store.ts';
import type { ErasureService } from '../../people/index.ts';
import { ERASURES_PER_RUN, type ErasureRequestRow, MAX_ATTEMPTS } from '../model.ts';
import { createErasureRequestRepository } from '../repository.ts';
import {
  type RequestContext,
  type Result,
  runErase,
  runPreview,
  runReconcile,
} from './requests.ts';

export interface ErasureRequestOptions {
  readonly erasure: ErasureService;
  /** Test-only: people one run of a reconciliation erases. */
  readonly perRun?: number;
}

const carryOut = (
  context: RequestContext,
  scope: RequestScope,
  request: ErasureRequestRow,
  now: number,
): Promise<Result> => {
  switch (request.kind) {
    case 'erase':
      return runErase(context, scope, request, now);
    case 'preview':
      return runPreview(context, request, now);
    case 'reconcile':
      return runReconcile(context, scope, request, now);
  }
};

export function createErasureRequestsJob(
  deps: Pick<AppDeps, 'db' | 'config'>,
  store: ObjectStore,
  options: ErasureRequestOptions,
): ScheduledJob {
  const repo = createErasureRequestRepository(deps.db);
  const perRun = options.perRun ?? ERASURES_PER_RUN;
  const context: RequestContext = { deps, store, erasure: options.erasure, repo, perRun };

  /** One claimed request. The audit entries carry the request's own ID, as the operator's log does. */
  async function handle(job: RequestScope, id: string, now: number): Promise<void> {
    const request = await repo.read(id).catch((error: unknown) => {
      if (error instanceof Error && error.name === 'RowShapeError') return 'malformed' as const;
      throw error;
    });
    if (request === null) return;
    const log = (outcome: string): void =>
      job.logger.info({ event: 'erasure.request_finished', erasureRequest: id, outcome });
    if (request === 'malformed' || request.attempts > MAX_ATTEMPTS) {
      const outcome = request === 'malformed' ? 'malformed' : 'failed';
      await repo.refuse(id, now, outcome, now);
      log(outcome);
      return;
    }
    const scope = { trace: { ...job.trace, requestId: id }, logger: job.logger };
    const result = await carryOut(context, scope, request, now);
    if (result === 'continue') {
      await repo.release(id, now);
      return;
    }
    await (result.state === 'done' ? repo.done : repo.refuse)(id, now, result.outcome, now);
    log(result.outcome);
  }

  return {
    name: 'erasure.requests',
    schedule: EVERY_FIVE_MINUTES,
    // The preview and the reconciliation run only while closed; an erasure is refused then.
    runsWhenClosed: true,
    async run(scope, now) {
      if (!(await repo.isMigrated())) {
        scope.logger.warn({ event: 'erasure.requests_not_migrated' });
        return;
      }
      await repo.tidy(now);
      const failures: unknown[] = [];
      for (const id of await repo.waiting(now)) {
        // A preview earlier in this list may have cancelled it, or another run taken it.
        if (!(await repo.claim(id, now))) continue;
        try {
          await handle(scope, id, now);
        } catch (error) {
          // The claim stays, so it is tried again in ten minutes; the next request goes on.
          failures.push(error);
        }
      }
      if (failures.length > 0) throw failures[0];
    },
  };
}
