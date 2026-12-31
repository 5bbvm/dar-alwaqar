// The admins' lists and the person page (T1.3a). Who belongs to a list comes from the module that knows it,
// as IDs; the names, the search and the page come from people, in one statement.
import { centerDate, type Role } from '@dar-alwaqar/shared';
import { AppError } from '../../../platform/http/problem.ts';
import type { AppDeps } from '../../../platform/http/types.ts';
import { accountsWithRole, accountView, rolesOf } from '../../accounts/index.ts';
import {
  type Enrollment,
  enrollmentsFrom,
  enrollmentsOf,
  guardianLinks,
  type Link,
} from '../../enrollment/index.ts';
import {
  findEditablePerson,
  findSameName,
  getPersonNames,
  listPeople,
  studentIds,
} from '../../people/index.ts';
import { findSection, listSections, type SectionView, sectionNames } from '../../sections/index.ts';
import type {
  ListPeopleRequest,
  PeopleList,
  PersonPage,
  SameName,
  SectionList,
  SectionPage,
} from '../model.ts';

type Deps = Pick<AppDeps, 'db'>;

const ROLE_OF = {
  parents: 'parent',
  teachers: 'teacher',
  admins: 'admin',
} as const satisfies Record<Exclude<ListPeopleRequest['list'], 'students'>, Role>;

async function namesOf(deps: Deps, ids: readonly string[]): Promise<ReadonlyMap<string, string>> {
  return new Map((await getPersonNames(deps, ids)).map(({ id, fullName }) => [id, fullName]));
}

/** The names of each of these people's children, in the order they were linked. */
async function childrenOf(
  deps: Deps,
  ids: readonly string[],
  links: readonly Link[],
): Promise<(personId: string) => string[]> {
  const own = links.filter(({ guardianId }) => ids.includes(guardianId));
  const names = await namesOf(
    deps,
    own.map(({ studentId }) => studentId),
  );
  return (personId) =>
    own
      .filter(({ guardianId }) => guardianId === personId)
      .flatMap(({ studentId }) => names.get(studentId) ?? []);
}

async function listStudents(deps: Deps, request: ListPeopleRequest): Promise<PeopleList> {
  const { search, offset, awaitingFirstSignIn, withoutGuardian, withoutSection } = request;
  const [students, links, enrollments, names] = await Promise.all([
    awaitingFirstSignIn ? [] : studentIds(deps),
    withoutGuardian === true ? guardianLinks(deps) : [],
    enrollmentsFrom(deps, centerDate(Date.now())),
    sectionNames(deps),
  ]);
  const linked = new Set(links.map(({ studentId }) => studentId));
  // The oldest first, so today's section comes before tomorrow's.
  const sections = new Map<string, string>();
  for (const { studentId, sectionId } of enrollments) {
    if (!sections.has(studentId)) sections.set(studentId, sectionId);
  }
  const ids = students.filter(
    (id) => !linked.has(id) && !(withoutSection === true && sections.has(id)),
  );
  const { total, people } = await listPeople(deps, ids, search, offset);
  return {
    total,
    awaitingFirstSignIn: 0,
    people: people.map(({ id, fullName }) => ({
      personId: id,
      fullName,
      children: [],
      section: names.get(sections.get(id) ?? '') ?? null,
      account: null,
    })),
  };
}

export async function listDirectory(deps: Deps, request: ListPeopleRequest): Promise<PeopleList> {
  const { list, search, offset, awaitingFirstSignIn } = request;
  if (list === 'students') return listStudents(deps, request);
  const [holders, links] = await Promise.all([
    accountsWithRole(deps, ROLE_OF[list]),
    list === 'parents' ? guardianLinks(deps) : [],
  ]);
  const accounts = new Map(holders.map((account) => [account.personId, account]));
  const awaiting = [...accounts.values()].filter((account) => account.awaitingFirstSignIn);
  const ids = awaitingFirstSignIn ? awaiting.map(({ personId }) => personId) : [...accounts.keys()];
  const { total, people } = await listPeople(deps, ids, search, offset);
  const children = await childrenOf(
    deps,
    people.map(({ id }) => id),
    links,
  );
  return {
    total,
    awaitingFirstSignIn: awaiting.length,
    people: people.map(({ id, fullName }) => {
      const account = accounts.get(id);
      return {
        personId: id,
        fullName,
        children: children(id),
        section: null,
        account:
          account === undefined
            ? null
            : { status: account.status, awaitingFirstSignIn: account.awaitingFirstSignIn },
      };
    }),
  };
}

/** Who already has this name, in any spelling the search treats as one: a warning before creating. */
export async function sameName(deps: Deps, fullName: string): Promise<SameName> {
  const found = await findSameName(deps, fullName);
  if (found.length === 0) return { people: [] };
  const ids = found.map(({ id }) => id);
  const [roles, students, links] = await Promise.all([
    rolesOf(deps, ids),
    studentIds(deps, ids),
    guardianLinks(deps, ids),
  ]);
  const children = await childrenOf(deps, ids, links);
  return {
    people: found.map(({ id, fullName: name }) => ({
      personId: id,
      fullName: name,
      student: students.includes(id),
      children: children(id),
      roles: [...(roles.get(id) ?? [])],
    })),
  };
}

const timetableOf = ({ timetable: { current, upcoming, earliestStart } }: SectionView) => ({
  current: [...current],
  upcoming: upcoming === null ? null : { from: upcoming.from, slots: [...upcoming.slots] },
  earliestStart,
});

export async function sectionList(deps: Deps): Promise<SectionList> {
  const today = centerDate(Date.now());
  const [sections, enrollments] = await Promise.all([
    listSections(deps),
    enrollmentsFrom(deps, today),
  ]);
  // Someone erased on their last day has no name, and still has the row until tomorrow.
  const names = await namesOf(
    deps,
    enrollments.map(({ studentId }) => studentId),
  );
  const students = new Map<string, number>();
  for (const { studentId, sectionId, startsOn } of enrollments) {
    if (startsOn <= today && names.has(studentId))
      students.set(sectionId, (students.get(sectionId) ?? 0) + 1);
  }
  return {
    sections: sections.map((section) => ({
      sectionId: section.id,
      name: section.name,
      gender: section.gender,
      status: section.status,
      timetable: timetableOf(section),
      teachers: section.teacherIds.length,
      students: students.get(section.id) ?? 0,
    })),
  };
}

export async function sectionPage(deps: Deps, sectionId: string): Promise<SectionPage> {
  const [section, enrollments] = await Promise.all([
    findSection(deps, sectionId),
    enrollmentsFrom(deps, centerDate(Date.now()), sectionId),
  ]);
  if (section === null) throw new AppError(404, 'not_found');
  const { name, gender, status, groupLink, version, teacherIds } = section;
  const names = await namesOf(deps, [
    ...teacherIds,
    ...enrollments.map(({ studentId }) => studentId),
  ]);
  // A transfer called off by another one back leaves two stays that touch: one student, one row.
  const stays = new Map<string, Enrollment>();
  for (const stay of enrollments) {
    const first = stays.get(stay.studentId);
    stays.set(stay.studentId, first === undefined ? stay : { ...first, endsOn: stay.endsOn });
  }
  const student = ({ studentId, startsOn, endsOn }: Enrollment) => {
    const fullName = names.get(studentId);
    // Someone erased has no name, and is in no section.
    return fullName === undefined ? [] : [{ personId: studentId, fullName, startsOn, endsOn }];
  };
  return {
    sectionId,
    name,
    gender,
    status,
    groupLink,
    version,
    timetable: timetableOf(section),
    teachers: teacherIds.map((id) => ({ personId: id, fullName: names.get(id) ?? '' })),
    students: [...stays.values()]
      .flatMap(student)
      .sort((one, other) => one.fullName.localeCompare(other.fullName, 'ar')),
  };
}

export async function personPage(deps: Deps, personId: string): Promise<PersonPage> {
  const [person, account, students, links, enrollments, sections] = await Promise.all([
    findEditablePerson(deps, personId),
    accountView(deps, personId),
    studentIds(deps, [personId]),
    guardianLinks(deps, [personId]),
    enrollmentsOf(deps, personId),
    sectionNames(deps),
  ]);
  // Someone erased has the same answer as someone who never was.
  if (person === null) throw new AppError(404, 'not_found');
  const relatives = links.flatMap(({ studentId, guardianId }) => [studentId, guardianId]);
  const names = await namesOf(deps, relatives);
  const named = (ids: readonly string[]) =>
    ids.flatMap((id) => {
      const fullName = names.get(id);
      return fullName === undefined ? [] : [{ personId: id, fullName }];
    });
  return {
    personId,
    ...person,
    student: students.length > 0,
    guardians: named(
      links.filter((link) => link.studentId === personId).map((link) => link.guardianId),
    ),
    children: named(
      links.filter((link) => link.guardianId === personId).map((link) => link.studentId),
    ),
    enrollments: enrollments.map(({ id, sectionId, startsOn, endsOn }) => ({
      enrollmentId: id,
      sectionId,
      sectionName: sections.get(sectionId) ?? '',
      startsOn,
      endsOn,
    })),
    account: account === null ? null : { ...account, roles: [...account.roles] },
  };
}
