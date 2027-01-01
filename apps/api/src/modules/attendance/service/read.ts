// What is read about sessions (T2.2, T2.3): a teacher's own sessions, starting from the sections they are assigned
// to now, and one session with its students, for its teacher or an admin.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { sha256Hex } from '../../../platform/crypto/digest.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import {
  isOpenAt,
  readDaysAtCenter,
  type SessionKey,
  WINDOW_DAYS_BACK,
  windowOf,
} from '../../calendar/index.ts';
import { enrollmentsFrom, studentsOn } from '../../enrollment/index.ts';
import { activeAmong, getPersonNames, getPersonStatuses } from '../../people/index.ts';
import { sectionsTaughtBy } from '../../sections/index.ts';
import type { ListedSession, SessionAttendance, TeacherSessions } from '../model.ts';
import { createAttendanceRepository } from '../repository.ts';
import { type ActorIn, type Deps, sessionFor } from './actor.ts';
import type { EvaluationUse } from './evaluation-port.ts';

/** Today's sessions, and the earlier ones that still wait for their attendance. */
export async function teacherSessions(
  deps: Deps,
  caller: Principal,
  now: number = Date.now(),
): Promise<TeacherSessions> {
  const today = centerDate(now);
  const from = addDays(today, -WINDOW_DAYS_BACK);
  const [sections, days, stays] = await Promise.all([
    sectionsTaughtBy(deps, caller.personId, from),
    readDaysAtCenter(deps, from, today),
    enrollmentsFrom(deps, from),
  ]);
  const own = new Set(sections.map(({ id }) => id));
  const inOwn = stays.filter(({ sectionId }) => own.has(sectionId));
  const statuses = await getPersonStatuses(
    deps,
    inOwn.map(({ studentId }) => studentId),
  );
  const present = inOwn.filter(({ studentId }) => statuses.get(studentId) === 'active');
  const sessions = sections
    .flatMap((section) =>
      days.sessionsOf(section).map(
        (session): ListedSession => ({
          sectionId: section.id,
          sectionName: section.name,
          heldOn: session.heldOn,
          startsMinute: session.startsMinute,
          endsMinute: session.endsMinute,
          state: session.status,
          ...windowOf(session),
          students: present.filter(
            ({ sectionId, startsOn, endsOn }) =>
              sectionId === section.id &&
              startsOn <= session.heldOn &&
              (endsOn === null || endsOn > session.heldOn),
          ).length,
        }),
      ),
    )
    // The sections come by name, and the sort keeps their order.
    .sort((one, other) => one.opensAt - other.opensAt);
  const waiting = sessions.filter((session) => session.heldOn < today && isOpenAt(session, now));
  return {
    now,
    day: today,
    closure:
      days.closures.find(({ startsOn, endsOn }) => startsOn <= today && today <= endsOn)?.label ??
      null,
    today: sessions.filter(({ heldOn }) => heldOn === today),
    // With nobody in the section there is nothing to send.
    pending: waiting.filter(({ state, students }) => state === 'open' && students > 0),
    sent: waiting.filter(({ state }) => state === 'submitted'),
  };
}

/** Who can be marked: the section's students on that day, without those who were erased. */
export async function rosterOf(deps: Deps, { sectionId, heldOn }: SessionKey) {
  const students = await getPersonNames(deps, await studentsOn(deps, sectionId, heldOn));
  return { students, hash: await rosterHash(students.map(({ id }) => id)) };
}

/** One text for one set of students, whatever their order. */
export const rosterHash = (ids: readonly string[]): Promise<string> =>
  sha256Hex([...ids].sort().join(','));

const byName = new Intl.Collator('ar');

/** The session with its students. Someone erased since has no name, and is left out. */
export async function sessionAttendance(
  deps: Deps,
  evaluation: EvaluationUse,
  actorIn: ActorIn,
  caller: Principal,
  key: SessionKey,
  now: number = Date.now(),
): Promise<SessionAttendance> {
  const repo = createAttendanceRepository(deps.db);
  const actor = actorIn(deps, caller, key.sectionId);
  const { sectionName, session, submittedAt } = await sessionFor(deps, repo, actor, key);
  const view = {
    sectionId: key.sectionId,
    sectionName,
    heldOn: session.heldOn,
    startsMinute: session.startsMinute,
    endsMinute: session.endsMinute,
    state: session.status,
    ...windowOf(session),
    now,
    submittedAt,
  };
  if (session.status === 'submitted' && session.rowId !== null) {
    const [marks, evaluated, enrolled] = await Promise.all([
      repo.marksOf(session.rowId),
      evaluation(deps).versionsIn(session.rowId),
      actor.completes ? studentsOn(deps, key.sectionId, key.heldOn) : [],
    ]);
    const mark = new Map(marks.map((one) => [one.studentId, one]));
    const named = await getPersonNames(deps, [...new Set([...mark.keys(), ...enrolled])]);
    return {
      ...view,
      students: named
        .map(({ id, fullName }) => ({
          studentId: id,
          fullName,
          status: mark.get(id)?.status ?? null,
          version: mark.get(id)?.version ?? null,
          evaluationVersion: evaluated.get(id) ?? null,
        }))
        .sort((one, other) => byName.compare(one.fullName, other.fullName)),
      rosterHash: null,
    };
  }
  if (session.status === 'cancelled' || !actor.inTime(view, now)) {
    return { ...view, students: [], rosterHash: null };
  }
  const { students, hash } = await rosterOf(deps, key);
  return {
    ...view,
    students: students
      .map(({ id, fullName }) => ({
        studentId: id,
        fullName,
        status: null,
        version: null,
        evaluationVersion: null,
      }))
      .sort((one, other) => byName.compare(one.fullName, other.fullName)),
    rosterHash: students.length === 0 ? null : hash,
  };
}

/** How many were absent from each of these sessions, for the admin's home. Someone erased is not counted. */
export async function absencesIn(
  deps: Deps,
  sessionIds: readonly string[],
): Promise<ReadonlyMap<string, number>> {
  const repo = createAttendanceRepository(deps.db);
  const rows = await repo.absences(sessionIds, activeAmong(deps, repo.absentIn(sessionIds)));
  return new Map(rows.map(({ sessionId, absent }) => [sessionId, absent]));
}
