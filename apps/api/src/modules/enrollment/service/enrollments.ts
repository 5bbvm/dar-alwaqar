// Which section a student is in (T1.4, D-129): enrolling, transferring and ending. An open enrolment is
// only ever ended, so the past always reads the same. Every condition is in the batch that writes (D-120).
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { ErasureParticipant } from '../../../platform/erasure/participant.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps, RequestScope } from '../../../platform/http/types.ts';
import { liveAdmin } from '../../accounts/index.ts';
import { auditEntry } from '../../audit/index.ts';
import { activeStudent } from '../../people/index.ts';
import { activeSection, type SectionUse } from '../../sections/index.ts';
import {
  type DatedStay,
  type Enrollment,
  type EnrollmentRequest,
  type EnrollmentTarget,
  MAX_DAYS_BACK,
  type NewEnrollment,
} from '../model.ts';
import {
  type BatchStatement,
  createEnrollmentRepository,
  type EnrollmentRepository,
} from '../repository.ts';

type Deps = Pick<AppDeps, 'db'>;
type Scope = Pick<RequestScope, 'trace'>;

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/**
 * What the attendance module above this one knows (T2.2): an enrolment never ends on or before a day the
 * student was marked, or the mark would lie outside it.
 */
export type AttendanceUse = (deps: Deps) => {
  /** A condition: the student has no attendance on this day or later. */
  readonly noneFrom: (studentId: string, day: string) => BatchStatement;
  /** A value: the day after the student's last attendance, or NULL. */
  readonly dayAfterLast: (studentId: string) => BatchStatement;
};

/** Builds the batch behind its audit entry, or throws the refusal. */
type Plan = (repo: EnrollmentRepository, live: BatchStatement) => Promise<BatchStatement[]>;

async function change(deps: Deps, caller: Principal, studentId: string, plan: Plan): Promise<void> {
  const repo = createEnrollmentRepository(deps.db);
  const live = liveAdmin(deps, caller);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    if (!(await repo.holds(activeStudent(deps, studentId)))) throw new AppError(404, 'not_found');
    if (await repo.commit(await plan(repo, live))) return;
    if (!(await repo.holds(live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}

/** Refuses a day before `earliest`, more than 30 days back, or after `latest`. */
function checkDay(day: string, path: string, now: number, latest: string, earliest = ''): void {
  if (day >= addDays(centerDate(now), -MAX_DAYS_BACK) && day <= latest && day >= earliest) return;
  throw new AppError(422, 'validation_failed', { issues: [{ path, code: 'invalid_value' }] });
}

/** An enrolment starts today, or up to 30 days back when it is entered late. */
export const checkStart = (day: string, path: string, now: number): void =>
  checkDay(day, path, now, centerDate(now));

/** A condition: the student can be put in this section now. */
export const joinable = (deps: Deps, sectionId: string): BatchStatement =>
  activeSection(deps, sectionId);

const started = (
  caller: Principal,
  studentId: string,
  { sectionId, startsOn }: NewEnrollment,
  now: number,
) =>
  ({
    action: 'enrollment.started',
    actorId: caller.personId,
    subjectId: studentId,
    occurredAt: now,
    details: { sectionId, startsOn },
  }) as const;

/** A new student's first enrolment and its audit entry, for a batch whose guard checked the section. */
export function enrollStatements(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  studentId: string,
  enrollment: NewEnrollment,
  now: number,
): BatchStatement[] {
  return [
    createEnrollmentRepository(deps.db).enroll({ id: randomId(), studentId, ...enrollment }, now),
    auditEntry(scope, started(caller, studentId, enrollment, now)),
  ];
}

export async function enroll(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  studentId: string,
  { enrollmentId, sectionId, startsOn }: EnrollmentRequest,
  now: number = Date.now(),
): Promise<void> {
  checkStart(startsOn, 'startsOn', now);
  await change(deps, caller, studentId, async (repo, live) => {
    const unknown = repo.unknownEnrollment(enrollmentId);
    const section = joinable(deps, sectionId);
    const free = repo.freeFrom(studentId, startsOn);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    if (!(await repo.holds(section))) throw new AppError(409, 'section_unavailable');
    if (!(await repo.holds(free))) throw new AppError(409, 'enrollment_overlap');
    const onlyIf = repo.all([activeStudent(deps, studentId), unknown, section, free, live]);
    return [
      auditEntry(scope, started(caller, studentId, { sectionId, startsOn }, now), {
        subject: repo.personWhile(studentId, onlyIf),
      }),
      repo.enroll({ id: enrollmentId, studentId, sectionId, startsOn }, now),
    ];
  });
}

/** The student's enrolment, still open: 404 when it is not theirs, stale when someone ended it. */
async function openEnrollment(
  repo: EnrollmentRepository,
  { studentId, enrollmentId }: EnrollmentTarget,
): Promise<Enrollment> {
  const found = await repo.findEnrollment(studentId, enrollmentId);
  if (found === null) throw new AppError(404, 'not_found');
  if (found.endsOn !== null) throw new AppError(409, 'stale_version');
  return found;
}

/** Ends one enrolment and starts the next on the same day, tomorrow at the latest. */
export async function transfer(
  deps: Deps,
  attendance: AttendanceUse,
  scope: Scope,
  caller: Principal,
  target: EnrollmentTarget,
  next: EnrollmentRequest,
  now: number = Date.now(),
): Promise<void> {
  const { studentId, enrollmentId } = target;
  const { sectionId, startsOn } = next;
  await change(deps, caller, studentId, async (repo, live) => {
    const unknown = repo.unknownEnrollment(next.enrollmentId);
    const section = joinable(deps, sectionId);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    const open = await openEnrollment(repo, target);
    checkDay(startsOn, 'startsOn', now, addDays(centerDate(now), 1), open.startsOn);
    if (sectionId === open.sectionId || !(await repo.holds(section))) {
      throw new AppError(409, 'section_unavailable');
    }
    const unmarked = attendance(deps).noneFrom(studentId, startsOn);
    if (!(await repo.holds(unmarked))) throw new AppError(409, 'attendance_recorded');
    const onlyIf = repo.all([repo.stillOpen(enrollmentId), unknown, section, unmarked, live]);
    return [
      auditEntry(
        scope,
        {
          action: 'enrollment.transferred',
          actorId: caller.personId,
          subjectId: studentId,
          occurredAt: now,
          details: { fromSectionId: open.sectionId, sectionId, startsOn },
        },
        { subject: repo.personWhile(studentId, onlyIf) },
      ),
      repo.endEnrollment(enrollmentId, startsOn, now),
      repo.enroll({ id: next.enrollmentId, studentId, sectionId, startsOn }, now),
    ];
  });
}

/** `endsOn` is the first day the student is no longer in the section: tomorrow at the latest. */
export async function endEnrollment(
  deps: Deps,
  attendance: AttendanceUse,
  scope: Scope,
  caller: Principal,
  target: EnrollmentTarget,
  endsOn: string,
  now: number = Date.now(),
): Promise<void> {
  const { studentId, enrollmentId } = target;
  await change(deps, caller, studentId, async (repo, live) => {
    const open = await openEnrollment(repo, target);
    checkDay(endsOn, 'endsOn', now, addDays(centerDate(now), 1), open.startsOn);
    const unmarked = attendance(deps).noneFrom(studentId, endsOn);
    if (!(await repo.holds(unmarked))) throw new AppError(409, 'attendance_recorded');
    return [
      auditEntry(
        scope,
        {
          action: 'enrollment.ended',
          actorId: caller.personId,
          subjectId: studentId,
          occurredAt: now,
          details: { sectionId: open.sectionId, endsOn },
        },
        {
          subject: repo.personWhile(
            studentId,
            repo.all([repo.stillOpen(enrollmentId), unmarked, live]),
          ),
        },
      ),
      repo.endEnrollment(enrollmentId, endsOn, now),
    ];
  });
}

/** The students in a section on a day, erased ones too: as IDs, and as a SELECT for another module's batch. */
export const studentsOn = (deps: Deps, sectionId: string, day: string): Promise<string[]> =>
  createEnrollmentRepository(deps.db).studentsOn(sectionId, day);
export const enrolledOn = (deps: Deps, sectionId: string, day: string): BatchStatement =>
  createEnrollmentRepository(deps.db).enrolledOn(sectionId, day);

/** Everyone's enrolments that are not over by this day, or of one section only. */
export const enrollmentsFrom = (deps: Deps, day: string, sectionId?: string) => {
  const repo = createEnrollmentRepository(deps.db);
  return sectionId === undefined ? repo.enrollmentsFrom(day) : repo.sectionFrom(sectionId, day);
};

/** The stays that reach past this day, or every one a section had, with the time each was entered (T2.3). */
export const staysSince = (deps: Deps, day: string): Promise<DatedStay[]> =>
  createEnrollmentRepository(deps.db).staysSince(day);
export const staysIn = (deps: Deps, sectionId: string): Promise<DatedStay[]> =>
  createEnrollmentRepository(deps.db).staysIn(sectionId);

/** A student's enrolments, the newest first, without those that covered no day. */
export const enrollmentsOf = (deps: Deps, studentId: string): Promise<readonly Enrollment[]> =>
  createEnrollmentRepository(deps.db).enrollmentsOf(studentId);

/** The sections module's question (T1.4): a section with an open enrolment is not archived. */
export const createSectionUse: SectionUse = (deps) => ({
  empty: (sectionId) => createEnrollmentRepository(deps.db).nobodyIn(sectionId),
});

/**
 * The enrolments' erasure participant (D-089, D-119). Anonymising ends the open one and keeps the rows, which
 * hold IDs and days only; a hard delete removes them. A student marked today leaves tomorrow (T2.2).
 */
export function createEnrollmentsErasure(
  deps: Deps,
  attendance: AttendanceUse,
): ErasureParticipant {
  const repo = createEnrollmentRepository(deps.db);
  return {
    name: 'enrollments',
    columns: [{ table: 'enrollments', column: 'student_id', kind: 'subject' }],
    anonymise: async (personId) => {
      const now = Date.now();
      const marked = attendance(deps).dayAfterLast(personId);
      return [repo.endOpenOf(personId, centerDate(now), marked, now)];
    },
    hardDelete: async (personId) => [repo.deleteEnrollmentsOf(personId)],
  };
}
