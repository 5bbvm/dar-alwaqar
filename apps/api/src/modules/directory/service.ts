// The admins' lists and the person page (T1.3a). Who belongs to a list comes from the module that knows it,
// as IDs; the names, the search and the page come from people, in one statement.
import type { Role } from '@dar-alwaqar/shared';
import { AppError } from '../../platform/http/problem.ts';
import type { AppDeps } from '../../platform/http/types.ts';
import { accountsWithRole, accountView, rolesOf } from '../accounts/index.ts';
import { findEditablePerson, findSameName, listPeople, studentIds } from '../people/index.ts';
import type { ListPeopleRequest, PeopleList, PersonPage, SameName } from './model.ts';

type Deps = Pick<AppDeps, 'db'>;

const ROLE_OF = {
  parents: 'parent',
  teachers: 'teacher',
  admins: 'admin',
} as const satisfies Record<Exclude<ListPeopleRequest['list'], 'students'>, Role>;

export async function listDirectory(deps: Deps, request: ListPeopleRequest): Promise<PeopleList> {
  const { list, search, offset, awaitingFirstSignIn } = request;
  if (list === 'students') {
    const ids = awaitingFirstSignIn ? [] : await studentIds(deps);
    const { total, people } = await listPeople(deps, ids, search, offset);
    return {
      total,
      awaitingFirstSignIn: 0,
      people: people.map(({ id, fullName }) => ({ personId: id, fullName, account: null })),
    };
  }
  const accounts = new Map(
    (await accountsWithRole(deps, ROLE_OF[list])).map((account) => [account.personId, account]),
  );
  const awaiting = [...accounts.values()].filter((account) => account.awaitingFirstSignIn);
  const ids = awaitingFirstSignIn ? awaiting.map(({ personId }) => personId) : [...accounts.keys()];
  const { total, people } = await listPeople(deps, ids, search, offset);
  return {
    total,
    awaitingFirstSignIn: awaiting.length,
    people: people.map(({ id, fullName }) => {
      const account = accounts.get(id);
      return {
        personId: id,
        fullName,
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
  const [roles, students] = await Promise.all([rolesOf(deps, ids), studentIds(deps, ids)]);
  return {
    people: found.map(({ id, fullName: name }) => ({
      personId: id,
      fullName: name,
      student: students.includes(id),
      roles: [...(roles.get(id) ?? [])],
    })),
  };
}

export async function personPage(deps: Deps, personId: string): Promise<PersonPage> {
  const [person, account, students] = await Promise.all([
    findEditablePerson(deps, personId),
    accountView(deps, personId),
    studentIds(deps, [personId]),
  ]);
  // Someone erased has the same answer as someone who never was.
  if (person === null) throw new AppError(404, 'not_found');
  return {
    personId,
    ...person,
    student: students.length > 0,
    account: account === null ? null : { ...account, roles: [...account.roles] },
  };
}
