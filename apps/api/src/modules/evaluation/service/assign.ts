// The next assignment (T2.4): it belongs to the student, not to a session. Only a teacher of the section the student
// is in today sees and replaces it here: someone who taught them before a transfer does not.
import { centerDate } from '@dar-alwaqar/shared';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { liveAs } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import { enrolledOn, enrollmentsOf } from '../../enrollment/index.ts';
import { activeStudent } from '../../people/index.ts';
import { teachesSection } from '../../sections/index.ts';
import {
  ASSIGNMENT_MAX_LENGTH,
  type Assignment,
  cleanText,
  type ReplaceAssignmentRequest,
  type StudentEvaluation,
} from '../model.ts';
import { type BatchStatement, createEvaluationRepository } from '../repository.ts';
import { assignmentPlace, type Deps, notesRing, openText, sealText } from './texts.ts';

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** The section the student is in today, when the caller teaches it, with the conditions that say so. */
async function taughtIn(deps: Deps, caller: Principal, studentId: string, now: number) {
  const repo = createEvaluationRepository(deps.db);
  const today = centerDate(now);
  const stay = (await enrollmentsOf(deps, studentId)).find(
    ({ startsOn, endsOn }) => startsOn <= today && (endsOn === null || endsOn > today),
  );
  if (stay === undefined) return null;
  const { sectionId } = stay;
  const conditions: BatchStatement[] = [
    teachesSection(deps, sectionId, caller.personId),
    repo.isIn(studentId, enrolledOn(deps, sectionId, today)),
    activeStudent(deps, studentId),
  ];
  return (await repo.holds(repo.all(conditions))) ? { sectionId, conditions } : null;
}

/** The current assignment, for a teacher who has the student now; for everyone else, that they have none. */
export async function assignmentFor(
  deps: Deps,
  scope: RequestScope,
  caller: Principal,
  studentId: string,
  now: number,
): Promise<Pick<StudentEvaluation, 'assignable' | 'assignment'>> {
  if (caller.activeRole !== 'teacher' || (await taughtIn(deps, caller, studentId, now)) === null) {
    return { assignable: false, assignment: null };
  }
  const stored = await createEvaluationRepository(deps.db).currentAssignment(studentId);
  if (stored === null) return { assignable: true, assignment: null };
  const place = assignmentPlace(studentId, stored.id);
  const text = await openText(scope, notesRing(deps), stored, place);
  return { assignable: true, assignment: { assignmentId: stored.id, text } };
}

export async function replaceAssignment(
  deps: Deps,
  scope: RequestScope,
  caller: Principal,
  studentId: string,
  { assignmentId, text: typed, replaces }: ReplaceAssignmentRequest,
  now: number = Date.now(),
): Promise<Assignment> {
  const text = cleanText(typed, ASSIGNMENT_MAX_LENGTH);
  if (text === undefined || text === null) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'text', code: 'invalid_value' }],
    });
  }
  const repo = createEvaluationRepository(deps.db);
  const live = liveAs(deps, caller, 'teacher');
  const ring = notesRing(deps);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const taught = await taughtIn(deps, caller, studentId, now);
    if (taught === null) throw new AppError(404, 'not_found');
    const current = await repo.currentAssignment(studentId);
    const place = assignmentPlace(studentId, assignmentId);
    // The answer to the first try was lost. With another text it is a new assignment, and needs an ID of its own.
    if (current?.id === assignmentId) {
      const saved = await openText(scope, ring, current, place);
      if (saved !== null && saved !== text) throw new AppError(409, 'stale_version');
      return { assignmentId, text: saved };
    }
    if ((current?.id ?? null) !== replaces) throw new AppError(409, 'stale_version');
    const unknown = repo.unknownAssignment(assignmentId);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    const onlyIf = repo.all([
      repo.currentIs(studentId, replaces),
      unknown,
      ...taught.conditions,
      live,
    ]);
    const written = await repo.commit([
      auditEntry(
        scope,
        {
          action: 'assignment.replaced',
          actorId: caller.personId,
          subjectId: studentId,
          occurredAt: now,
          details: { sectionId: taught.sectionId },
        },
        { subject: repo.subjectWhile(studentId, onlyIf) },
      ),
      repo.replaceCurrent(studentId, now),
      repo.assign(assignmentId, studentId, await sealText(ring, text, place), now),
    ]);
    if (written) return { assignmentId, text };
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}
