// The admin's home (T1.5): the center's numbers and today's sessions, in one request. Missing attendance joins
// it with attendance (T2.3).
import { centerDate } from '@dar-alwaqar/shared';
import type { AppDeps } from '../../../platform/http/types.ts';
import { accountsWithRole } from '../../accounts/index.ts';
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
  const people = [...parents, ...teachers].map(({ personId }) => personId);
  // Someone erased has no name, and is counted nowhere.
  const names = new Map(
    (
      await getPersonNames(deps, [
        ...new Set([...students, ...people, ...sections.flatMap(({ teacherIds }) => teacherIds)]),
      ])
    ).map(({ id, fullName }) => [id, fullName]),
  );
  const known = (accounts: typeof parents) =>
    accounts.filter(({ personId }) => names.has(personId)).length;
  const enrolled = new Set(enrollments.map(({ studentId }) => studentId));
  const active = students.filter((id) => names.has(id));
  const enrolledStudents = active.filter((id) => enrolled.has(id)).length;
  return {
    enrolledStudents,
    studentsWithoutSection: active.length - enrolledStudents,
    parents: known(parents),
    teachers: known(teachers),
    activeSections: sections.filter(({ status }) => status === 'active').length,
    today: {
      day: today,
      closure: day.closure,
      // The sections come by name, and the sort keeps their order.
      sessions: sections
        .flatMap((section) =>
          day.sessionsOf(section).map(({ startsMinute, endsMinute, status }) => ({
            sectionId: section.id,
            sectionName: section.name,
            startsMinute,
            endsMinute,
            cancelled: status === 'cancelled',
            teachers: section.teacherIds.flatMap((id) => names.get(id) ?? []),
          })),
        )
        .sort((one, other) => one.startsMinute - other.startsMinute),
    },
  };
}
