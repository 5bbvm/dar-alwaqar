// The admin's home (T1.5): the center's numbers and today's sessions, in one request. Missing attendance is a
// request of its own, to the attendance module (T2.3).
import { centerDate } from '@dar-alwaqar/shared';
import type { AppDeps } from '../../../platform/http/types.ts';
import { accountsWithRole } from '../../accounts/index.ts';
import { absencesIn } from '../../attendance/index.ts';
import { readDayAtCenter } from '../../calendar/index.ts';
import { enrollmentsFrom } from '../../enrollment/index.ts';
import { getPersonNames, studentIds } from '../../people/index.ts';
import { listSections } from '../../sections/index.ts';
import type { AdminHome } from '../model.ts';

/** Two rounds of reads, whatever the center's size. */
export async function adminHome(
  deps: Pick<AppDeps, 'db'>,
  now: number = Date.now(),
): Promise<AdminHome> {
  const today = centerDate(now);
  const [students, enrollments, parents, teachers, sections, day] = await Promise.all([
    studentIds(deps),
    enrollmentsFrom(deps, today),
    accountsWithRole(deps, 'parent'),
    accountsWithRole(deps, 'teacher'),
    listSections(deps, now),
    readDayAtCenter(deps, today),
  ]);
  // The sections come by name, and the sort keeps their order.
  const sessions = sections
    .flatMap((section) => day.sessionsOf(section).map((session) => ({ section, session })))
    .sort((one, other) => one.session.startsMinute - other.session.startsMinute);
  const people = [...parents, ...teachers].map(({ personId }) => personId);
  // Someone erased has no name, and is counted nowhere.
  const [named, absences] = await Promise.all([
    getPersonNames(deps, [
      ...new Set([...students, ...people, ...sections.flatMap(({ teacherIds }) => teacherIds)]),
    ]),
    absencesIn(
      deps,
      sessions.flatMap(({ session }) => session.rowId ?? []),
    ),
  ]);
  const names = new Map(named.map(({ id, fullName }) => [id, fullName]));
  const known = (accounts: typeof parents) =>
    accounts.filter(({ personId }) => names.has(personId)).length;
  const enrolled = new Set(enrollments.map(({ studentId }) => studentId));
  const active = students.filter((id) => names.has(id));
  const enrolledStudents = active.filter((id) => enrolled.has(id)).length;
  return {
    now,
    enrolledStudents,
    studentsWithoutSection: active.length - enrolledStudents,
    parents: known(parents),
    teachers: known(teachers),
    activeSections: sections.filter(({ status }) => status === 'active').length,
    today: {
      day: today,
      closure: day.closure,
      sessions: sessions.map(({ section, session }) => ({
        sectionId: section.id,
        sectionName: section.name,
        startsMinute: session.startsMinute,
        endsMinute: session.endsMinute,
        cancelled: session.status === 'cancelled',
        submitted: session.status === 'submitted',
        absent: absences.get(session.rowId ?? '') ?? 0,
        teachers: section.teacherIds.flatMap((id) => names.get(id) ?? []),
      })),
    },
  };
}
