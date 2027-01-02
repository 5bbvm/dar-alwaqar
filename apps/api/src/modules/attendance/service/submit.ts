// Submitting a session's attendance (T2.2, D-120, D-134): once, for the whole list. What the teacher saw is
// checked first, and again inside the batch that writes it.
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import type { RequestScope } from '../../../platform/http/types.ts';
import { auditEntry } from '../../audit/index.ts';
import { type SessionKey, stillToSubmit, submitSession, windowOf } from '../../calendar/index.ts';
import { enrolledOn } from '../../enrollment/index.ts';
import { announceStatuses } from '../../notifications/index.ts';
import { activeAmong } from '../../people/index.ts';
import { armPush } from '../../push/index.ts';
import type { SubmitAttendanceRequest } from '../model.ts';
import {
  type AttendanceRepository,
  type BatchStatement,
  createAttendanceRepository,
} from '../repository.ts';
import { type Actor, type ActorIn, type Deps, sessionFor, stillMay } from './actor.ts';
import { rosterHash, rosterOf } from './read.ts';

/** One reading of the state, and one more when it changed before the write. */
const ATTEMPTS = 2;

/** Whether this very list and these exceptions are what is stored: the answer to the first try was lost. */
async function alreadySaved(
  repo: AttendanceRepository,
  sessionId: string,
  request: SubmitAttendanceRequest,
): Promise<boolean> {
  const marks = await repo.marksOf(sessionId);
  const asked = new Map(request.exceptions.map(({ studentId, status }) => [studentId, status]));
  return (
    (await rosterHash(marks.map(({ studentId }) => studentId))) === request.rosterHash &&
    marks.filter(({ status }) => status !== 'present').length === asked.size &&
    marks.every(({ studentId, status }) => (asked.get(studentId) ?? 'present') === status)
  );
}

/** The batch, or null when this was saved before. Throws the refusal. */
async function plan(
  deps: Deps,
  scope: Pick<RequestScope, 'trace'>,
  repo: AttendanceRepository,
  actor: Actor,
  key: SessionKey,
  request: SubmitAttendanceRequest,
  now: number,
): Promise<BatchStatement[] | null> {
  const found = await sessionFor(deps, repo, actor, key);
  const { session } = found;
  // Before the time is checked: a repeated request may arrive late.
  if (session.status === 'submitted') {
    if (await alreadySaved(repo, session.rowId ?? '', request)) return null;
    throw new AppError(409, 'session_submitted');
  }
  if (session.status === 'cancelled' || !actor.inTime(windowOf(session), now)) {
    throw new AppError(409, 'session_not_open');
  }
  const { students, hash } = await rosterOf(deps, key);
  if (students.length === 0) throw new AppError(409, 'session_not_open');
  if (hash !== request.rosterHash) throw new AppError(409, 'roster_changed');
  const ids = students.map(({ id }) => id);
  const exceptions = new Map(
    request.exceptions.map(({ studentId, status }) => [studentId, status]),
  );
  if (request.exceptions.some(({ studentId }) => !ids.includes(studentId))) {
    throw new AppError(422, 'validation_failed', {
      issues: [{ path: 'exceptions', code: 'invalid_value' }],
    });
  }
  const onlyIf = repo.all([
    ...stillToSubmit(deps, key, found),
    repo.exactly(activeAmong(deps, enrolledOn(deps, key.sectionId, key.heldOn)), ids),
    ...stillMay(actor),
  ]);
  const sessionId = session.rowId ?? randomId();
  const marks = ids.map((studentId) => ({
    studentId,
    status: exceptions.get(studentId) ?? ('present' as const),
  }));
  return [
    auditEntry(
      scope,
      {
        action: 'attendance.submitted',
        actorId: actor.caller.personId,
        subjectId: key.sectionId,
        occurredAt: now,
        details: { heldOn: key.heldOn, startsMinute: key.startsMinute },
      },
      { subject: repo.subjectWhile(key.sectionId, onlyIf) },
    ),
    submitSession(deps, sessionId, key, found, now),
    repo.mark(sessionId, marks, now),
    // After the statuses, which the notices refer to.
    announceStatuses(
      deps,
      sessionId,
      marks.map(({ studentId, status }) => ({ studentId, kind: status })),
      now,
    ),
    ...armPush(deps, sessionId, windowOf(session).closesAt, now),
  ];
}

export async function submitAttendance(
  deps: Deps,
  scope: Pick<RequestScope, 'trace'>,
  actorIn: ActorIn,
  caller: Principal,
  key: SessionKey,
  request: SubmitAttendanceRequest,
  now: number = Date.now(),
): Promise<void> {
  const repo = createAttendanceRepository(deps.db);
  const actor = actorIn(deps, caller, key.sectionId);
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const statements = await plan(deps, scope, repo, actor, key, request, now);
    if (statements === null || (await repo.commit(statements))) return;
    if (!(await repo.holds(actor.live))) throw new AppError(401, 'unauthenticated');
  }
  throw new AppError(409, 'stale_version');
}
