// The people pages' calls (T1.3a, D-124). A name typed to search travels in the body, never in an address.
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type PeopleKind = Schemas['ListPeopleRequest']['list'];
export type PeopleList = Schemas['PeopleList'];
export type PersonPage = Schemas['PersonPage'];

/** A child's parent, or a parent's child. */
export type Relative = PersonPage['guardians'][number];

/** A parent chosen for a child. The children tell two parents of one name apart. */
export interface ChosenParent extends Relative {
  readonly children: readonly string[];
}

export type SamePerson = Schemas['SameName']['people'][number];
export type NewPersonKind = 'student' | 'parent' | 'teacher';

/** Someone being added. The browser makes the ID once per form, so a repeated request never makes a second person. */
export interface NewPerson {
  readonly kind: NewPersonKind;
  readonly personId: string;
  /** A new student's parents, known before the form opens. */
  readonly guardians: readonly ChosenParent[];
}
/** Made by the browser, 32 hex characters. */
export const newPersonId = (): string => crypto.randomUUID().replaceAll('-', '');

export const newPerson = (
  kind: NewPersonKind,
  guardians: readonly ChosenParent[] = [],
): NewPerson => ({
  kind,
  guardians,
  personId: newPersonId(),
});

type Requests = Pick<Api, 'request'>;

export const listPeople = (
  api: Requests,
  body: Schemas['ListPeopleRequest'],
): Promise<ApiResult<PeopleList>> =>
  api.request<PeopleList>((client, init) =>
    client.POST('/api/admin/people/search', { ...init, body }),
  );

export const readPerson = (api: Requests, personId: string): Promise<ApiResult<PersonPage>> =>
  api.request<PersonPage>((client, init) =>
    client.GET('/api/admin/people/{personId}', { ...init, params: { path: { personId } } }),
  );

const at = (personId: string) => ({ params: { path: { personId } } });

export const updatePerson = (
  api: Requests,
  personId: string,
  body: Schemas['UpdatePersonRequest'],
): Promise<ApiResult<Schemas['PersonDetails']>> =>
  api.request<Schemas['PersonDetails']>((client, init) =>
    client.PUT('/api/admin/people/{personId}', { ...init, ...at(personId), body }),
  );

export const resetPassword = (
  api: Requests,
  personId: string,
): Promise<ApiResult<Schemas['AccountSlip']>> =>
  api.request<Schemas['AccountSlip']>((client, init) =>
    client.POST('/api/admin/accounts/{personId}/reset-password', { ...init, ...at(personId) }),
  );

export const setEnabled = (
  api: Requests,
  personId: string,
  enabled: boolean,
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    enabled
      ? client.POST('/api/admin/accounts/{personId}/enable', { ...init, ...at(personId) })
      : client.POST('/api/admin/accounts/{personId}/disable', { ...init, ...at(personId) }),
  );

/** The roles an admin gives and takes; the others are not changed on this page. */
export const MANAGED_ROLES = ['parent', 'teacher'] as const;
export type ManagedRole = (typeof MANAGED_ROLES)[number];

export const setRole = (
  api: Requests,
  personId: string,
  role: ManagedRole,
  grant: boolean,
): Promise<ApiResult<null>> => {
  const params = { path: { personId, role } };
  return api.request<null>((client, init) =>
    grant
      ? client.PUT('/api/admin/accounts/{personId}/roles/{role}', { ...init, params })
      : client.DELETE('/api/admin/accounts/{personId}/roles/{role}', { ...init, params }),
  );
};

export const setGuardian = (
  api: Requests,
  studentId: string,
  guardianId: string,
  linked: boolean,
): Promise<ApiResult<null>> => {
  const params = { path: { studentId, guardianId } };
  return api.request<null>((client, init) =>
    linked
      ? client.PUT('/api/admin/students/{studentId}/guardians/{guardianId}', { ...init, params })
      : client.DELETE('/api/admin/students/{studentId}/guardians/{guardianId}', {
          ...init,
          params,
        }),
  );
};

export const samePeople = (
  api: Requests,
  fullName: string,
): Promise<ApiResult<Schemas['SameName']>> =>
  api.request<Schemas['SameName']>((client, init) =>
    client.POST('/api/admin/people/same-name', { ...init, body: { fullName } }),
  );

export const createAccount = (
  api: Requests,
  body: Schemas['CreateAccountRequest'],
): Promise<ApiResult<Schemas['AccountSlip']>> =>
  api.request<Schemas['AccountSlip']>((client, init) =>
    client.POST('/api/admin/accounts', { ...init, body }),
  );

export const createStudent = (
  api: Requests,
  body: Schemas['CreateStudentRequest'],
): Promise<ApiResult<Schemas['Student']>> =>
  api.request<Schemas['Student']>((client, init) =>
    client.POST('/api/admin/students', { ...init, body }),
  );
