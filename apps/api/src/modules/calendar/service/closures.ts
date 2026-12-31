// The days without classes (T2.1). A closure is added or removed, never changed, and never lies over a
// session that has its attendance.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry } from '../../audit/index.ts';
import { NewPersonSchema } from '../../people/index.ts';
import {
  CLOSURE_LABEL_MAX_LENGTH,
  type Closure,
  type ClosureResult,
  type CreateClosureRequest,
  MAX_CLOSURE_DAYS,
  MAX_DAYS_AHEAD,
  MAX_DAYS_BACK,
} from '../model.ts';
import { createCalendarRepository } from '../repository.ts';
import { change, type Deps, invalid, type Scope } from './change.ts';

export const listClosures = (deps: Deps): Promise<Closure[]> =>
  createCalendarRepository(deps.db).closures();

/** The label in one form, by the same rule as a section's name. */
function validLabel(label: string): string {
  const parsed = NewPersonSchema.shape.fullName.safeParse(label);
  if (!parsed.success || parsed.data.length > CLOSURE_LABEL_MAX_LENGTH) throw invalid('label');
  return parsed.data;
}

export async function addClosure(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  request: CreateClosureRequest,
  now: number = Date.now(),
): Promise<ClosureResult> {
  const { closureId, startsOn, endsOn } = request;
  const today = centerDate(now);
  const closure = { ...request, label: validLabel(request.label) };
  if (startsOn < addDays(today, -MAX_DAYS_BACK) || startsOn > addDays(today, MAX_DAYS_AHEAD)) {
    throw invalid('startsOn');
  }
  if (endsOn < startsOn || endsOn >= addDays(startsOn, MAX_CLOSURE_DAYS)) throw invalid('endsOn');
  let submittedOn: string | null = null;
  await change(deps, caller, async (repo, live) => {
    const unknown = repo.unknownClosure(closureId);
    const free = repo.openFrom(closure);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    if (!(await repo.holds(free))) throw new AppError(409, 'closure_overlap');
    submittedOn = await repo.firstSubmitted(closure);
    if (submittedOn !== null) return null;
    return [
      auditEntry(
        scope,
        {
          action: 'closure.created',
          actorId: caller.personId,
          subjectId: closureId,
          occurredAt: now,
          details: { startsOn, endsOn },
        },
        {
          subject: repo.subjectWhile(
            closureId,
            repo.all([unknown, free, repo.nothingSubmitted(closure), live]),
          ),
        },
      ),
      repo.addClosure(closure, now),
    ];
  });
  return { saved: submittedOn === null, submittedOn };
}

export async function removeClosure(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  closureId: string,
  now: number = Date.now(),
): Promise<void> {
  await change(deps, caller, async (repo, live) => {
    const closure = await repo.findClosure(closureId);
    if (closure === null) throw new AppError(404, 'not_found');
    const { startsOn, endsOn } = closure;
    return [
      auditEntry(
        scope,
        {
          action: 'closure.removed',
          actorId: caller.personId,
          subjectId: closureId,
          occurredAt: now,
          details: { startsOn, endsOn },
        },
        {
          subject: repo.subjectWhile(closureId, repo.all([repo.closureExists(closureId), live])),
        },
      ),
      repo.removeClosure(closureId),
    ];
  });
}
