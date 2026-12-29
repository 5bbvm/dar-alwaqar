// Creating a student (T1.3a, D-119): the person, the student and the audit entry in one batch. No account and
// no password: in the first release a student does not sign in (D-116).
import type { Principal } from '../../platform/http/principal.ts';
import { AppError } from '../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../platform/http/types.ts';
import { liveAdmin } from '../accounts/index.ts';
import { auditEntry } from '../audit/index.ts';
import { getPersonSummary, NewPersonSchema, prepareStudent } from '../people/index.ts';
import type { CreateStudentRequest, Student } from './model.ts';
import { createEnrollmentRepository } from './repository.ts';

/**
 * The browser chose the ID, so a repeated request finds the child and is refused: before the batch, and
 * again inside it.
 */
export async function createStudent(
  deps: Pick<AppDeps, 'db'>,
  scope: Pick<RequestScope, 'trace'>,
  caller: Principal,
  request: CreateStudentRequest,
  now: number = Date.now(),
): Promise<Student> {
  const { personId } = request;
  const person = NewPersonSchema.safeParse(request);
  if (!person.success) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'fullName', code: 'invalid_format' }],
    });
  }
  const exists = async () => (await getPersonSummary(deps, personId)) !== null;
  if (await exists()) throw new AppError(409, 'already_exists');

  const repo = createEnrollmentRepository(deps.db);
  const student = prepareStudent(deps, { id: personId, ...person.data }, now);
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
      { subject: repo.personWhile(personId, student.onlyIf, liveAdmin(deps, caller)) },
    ),
    ...student.statements,
  ]);
  // Refused inside the batch: the same request got there first, or the caller is no longer signed in.
  if (!saved) {
    throw (await exists())
      ? new AppError(409, 'already_exists')
      : new AppError(401, 'unauthenticated');
  }
  return { personId, fullName: person.data.fullName };
}
