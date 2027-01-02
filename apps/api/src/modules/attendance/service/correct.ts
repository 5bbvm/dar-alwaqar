// Correcting one student's status (T2.3, D-119): by the section's teacher until 48 hours after the class, by an
// admin at any time. An admin also adds the status of a student whose enrolment was entered after the session
// was submitted. The status and its audit entry are written together, or not at all. Only someone who attended
// keeps an evaluation, so marking them absent also removes it, and only when the user agreed (T2.4).
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import { type SessionKey, windowOf } from '../../calendar/index.ts';
import { enrolledOn } from '../../enrollment/index.ts';
import { announceStatuses, withdrawEvaluation } from '../../notifications/index.ts';
import { activeAmong, activeStudent } from '../../people/index.ts';
import { armPush } from '../../push/index.ts';
import type { CorrectAttendanceRequest } from '../model.ts';
import {
  type AttendanceRepository,
  type BatchStatement,
  createAttendanceRepository,
} from '../repository.ts';
import { type Actor, type ActorIn, type Deps, sessionFor, stillMay } from './actor.ts';
import { attended, type EvaluationUse } from './evaluation-port.ts';

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** The batch, or null when the status is this one already. Throws the refusal. */
async function plan(
  deps: Deps,
  evaluation: EvaluationUse,
  scope: Pick<RequestScope, 'trace'>,
  repo: AttendanceRepository,
  actor: Actor,
  key: SessionKey,
  studentId: string,
  { status, version, removesEvaluation }: CorrectAttendanceRequest,
  now: number,
): Promise<BatchStatement[] | null> {
  const { session } = await sessionFor(deps, repo, actor, key);
  const { rowId } = session;
  // Once submitted it stays so, which the database also holds; before that there is nothing to correct.
  if (session.status !== 'submitted' || rowId === null) throw new AppError(409, 'stale_version');
  const mark = await repo.markOf(rowId, studentId);
  // Someone without a status was in the section that day, or is not on the list.
  const onList =
    mark === null
      ? repo.among(studentId, activeAmong(deps, enrolledOn(deps, key.sectionId, key.heldOn)))
      : activeStudent(deps, studentId);
  if ((mark === null && !actor.completes) || !(await repo.holds(onList))) {
    throw new AppError(404, 'not_found');
  }
  // The answer to the first try was lost, or a colleague made the same correction. Before the time is checked.
  const next = (version ?? 0) + 1;
  if (mark?.status === status && (mark.version === version || mark.version === next)) return null;
  if (!actor.inTime(windowOf(session), now)) throw new AppError(409, 'session_not_open');
  if ((mark?.version ?? null) !== version) throw new AppError(409, 'stale_version');
  const evaluations = evaluation(deps);
  const evaluated = attended(status) ? null : await evaluations.versionOf(rowId, studentId);
  // Only the one the user saw: a colleague may have written more since.
  if (evaluated !== null && removesEvaluation !== evaluated) {
    throw new AppError(409, 'evaluation_exists');
  }
  const conditions = [repo.markIs(rowId, studentId, version), onList, ...stillMay(actor)];
  // An evaluation saved in between is not removed unseen.
  if (!attended(status)) conditions.push(evaluations.isAt(rowId, studentId, evaluated));
  const entry = { actorId: actor.caller.personId, subjectId: studentId, occurredAt: now };
  const at = { sectionId: key.sectionId, heldOn: key.heldOn, startsMinute: key.startsMinute };
  return [
    auditEntry(
      scope,
      {
        action: 'attendance.corrected',
        ...entry,
        details: { ...at, from: mark?.status ?? 'none', to: status },
      },
      { subject: repo.subjectWhile(studentId, repo.all(conditions)) },
    ),
    // Before the status: the database refuses it while the evaluation is there.
    ...(evaluated === null
      ? []
      : [
          evaluations.remove(rowId, studentId),
          withdrawEvaluation(deps, rowId, studentId),
          auditEntry(scope, { action: 'evaluation.removed', ...entry, details: at }),
        ]),
    mark === null
      ? repo.mark(rowId, [{ studentId, status }], now)
      : repo.correct(rowId, studentId, status, now),
    // A status that was missing is no correction.
    announceStatuses(
      deps,
      rowId,
      [{ studentId, kind: mark === null ? status : `corrected_${status}` }],
      now,
    ),
    ...armPush(deps, rowId, windowOf(session).closesAt, now),
  ];
}

export async function correctAttendance(
  deps: Deps,
  evaluation: EvaluationUse,
  scope: Pick<RequestScope, 'trace'>,
  actorIn: ActorIn,
  caller: Principal,
  key: SessionKey,
  studentId: string,
  request: CorrectAttendanceRequest,
  now: number = Date.now(),
): Promise<void> {
  const repo = createAttendanceRepository(deps.db);
  const actor = actorIn(deps, caller, key.sectionId);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan(
      deps,
      evaluation,
      scope,
      repo,
      actor,
      key,
      studentId,
      request,
      now,
    );
    if (statements === null || (await repo.commit(statements))) return;
    if (!(await repo.holds(actor.live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}
