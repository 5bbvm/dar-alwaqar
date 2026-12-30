// Creating a student (T1.3a, D-119): the person, the student, the links to their parents (T1.3b), the
// section they join (T1.4) and the audit entries in one batch. No account and no password: in the first
// release a student does not sign in (D-116).
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { liveAdmin } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import { getPersonSummary, NewPersonSchema, prepareStudent } from '../../people/index.ts';
import type { CreateStudentRequest, Student } from '../model.ts';
import { createEnrollmentRepository } from '../repository.ts';
import { checkStart, enrollStatements, joinable } from './enrollments.ts';
import { linkable, linkStatements } from './guardians.ts';

/**
 * The browser chose the ID, so a repeated request finds the child and is refused: before the batch, and
 * again inside it. So a repeat never adds or changes a link either.
 */
export async function createStudent(
  deps: Pick<AppDeps, 'db'>,
  scope: Pick<RequestScope, 'trace'>,
  caller: Principal,
  request: CreateStudentRequest,
  now: number = Date.now(),
): Promise<Student> {
  const { personId, guardianIds = [], enrollment } = request;
  const person = NewPersonSchema.safeParse(request);
  if (!person.success) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'fullName', code: 'invalid_format' }],
    });
  }
  if (enrollment !== undefined) checkStart(enrollment.startsOn, 'enrollment.startsOn', now);
  const exists = async () => (await getPersonSummary(deps, personId)) !== null;
  if (await exists()) throw new AppError(409, 'already_exists');

  const repo = createEnrollmentRepository(deps.db);
  const student = prepareStudent(deps, { id: personId, ...person.data }, now);
  const live = liveAdmin(deps, caller);
  const section = enrollment === undefined ? [] : [joinable(deps, enrollment.sectionId)];
  const onlyIf = [student.onlyIf, ...guardianIds.map((id) => linkable(deps, id)), ...section, live];
  const saved = await repo.commit([
    auditEntry(
      scope,
      {
        action: 'student.created',
        actorId: caller.personId,
        subjectId: personId,
        occurredAt: now,
        details: {},
      },
      { subject: repo.personWhile(personId, repo.all(onlyIf)) },
    ),
    ...student.statements,
    ...guardianIds.flatMap((guardianId) =>
      linkStatements(deps, scope, caller, { studentId: personId, guardianId }, now),
    ),
    ...(enrollment === undefined
      ? []
      : enrollStatements(deps, scope, caller, personId, enrollment, now)),
  ]);
  // Refused inside the batch: the caller is no longer signed in, the same request got there first, the
  // section was archived, or one of the parents is not an active parent (any more).
  if (!saved) {
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
    if (await exists()) throw new AppError(409, 'already_exists');
    if (section[0] !== undefined && !(await repo.holds(section[0]))) {
      throw new AppError(409, 'section_unavailable');
    }
    throw new AppError(409, 'guardian_unavailable');
  }
  return { personId, fullName: person.data.fullName };
}
