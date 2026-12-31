// Carries out the list of access to take away again (T2.0b, D-131), only while the service is closed. The
// kinds go in a fixed order, and one kind starts only when nothing of the kinds before it is left: a role
// needs its links gone, and whether a password is refused depends on the admin role being gone.
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import { disableAgain, refusePasswordAgain, revokeRoleAgain } from '../../accounts/index.ts';
import { createRoleUse, unlinkAgain } from '../../enrollment/index.ts';
import { removeTeacherAgain } from '../../sections/index.ts';
import {
  ACCESS_ACTIONS,
  type AccessRequest,
  AccessRequestSchema,
  CHANGES_PER_RUN,
  type FinishedState,
} from '../model.ts';
import { createAccessRequestRepository } from '../repository.ts';

type Deps = Pick<AppDeps, 'db' | 'config'>;

async function takeAway(
  deps: Deps,
  scope: RequestScope,
  request: AccessRequest,
  now: number,
): Promise<FinishedState> {
  const { personId } = request;
  switch (request.action) {
    case 'unlink_guardian':
      return unlinkAgain(deps, scope, { studentId: request.otherId, guardianId: personId }, now);
    case 'remove_teacher':
      return removeTeacherAgain(
        deps,
        scope,
        { sectionId: request.otherId, teacherId: personId },
        now,
      );
    case 'revoke_role':
      return revokeRoleAgain(deps, createRoleUse, scope, { personId, role: request.role }, now);
    case 'disable_account':
      return disableAgain(deps, scope, personId, now);
    case 'refuse_password':
      return refusePasswordAgain(deps, scope, personId, now);
  }
}

export function createAccessRequestsJob(
  deps: Deps,
  { perRun = CHANGES_PER_RUN }: { readonly perRun?: number } = {},
): ScheduledJob {
  const repo = createAccessRequestRepository(deps.db);

  /** The changes this version knows; the others are refused, never guessed. */
  async function known(now: number): Promise<AccessRequest[]> {
    const requests: AccessRequest[] = [];
    for (const { otherId, role, ...stored } of await repo.pending()) {
      const parsed = AccessRequestSchema.safeParse({
        ...stored,
        ...(otherId === null ? {} : { otherId }),
        ...(role === null ? {} : { role }),
      });
      if (parsed.success) requests.push(parsed.data);
      else await repo.finish(stored.id, 'malformed', now);
    }
    return requests;
  }

  return {
    name: 'restore.access',
    schedule: EVERY_FIVE_MINUTES,
    runsWhenClosed: true,
    async run(scope, now) {
      // A restored copy can be older than the table; `migrate` follows.
      if (!(await repo.isMigrated())) return;
      await repo.tidy(now);
      if (deps.config.serviceMode === 'open') {
        await repo.refuseAll('service_open', now);
        return;
      }
      const requests = await known(now);
      let left = perRun;
      for (const action of ACCESS_ACTIONS) {
        const all = requests.filter((request) => request.action === action);
        const failures: unknown[] = [];
        for (const request of all.slice(0, left)) {
          // The audit entry carries the change's own ID.
          const own = { trace: { ...scope.trace, requestId: request.id }, logger: scope.logger };
          try {
            await repo.finish(request.id, await takeAway(deps, own, request, now), now);
          } catch (error) {
            // It stays pending for the next run; the others of its kind go on.
            failures.push(error);
          }
        }
        if (failures.length > 0) throw failures[0];
        if (all.length > left) return;
        left -= all.length;
      }
      if (requests.length > 0) {
        scope.logger.info({ event: 'restore.access_taken_away', changes: requests.length });
      }
    },
  };
}
