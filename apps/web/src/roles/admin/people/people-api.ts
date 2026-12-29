// The people pages' calls (T1.3a, D-124). A name typed to search travels in the body, never in an address.
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type PeopleKind = Schemas['ListPeopleRequest']['list'];
export type PeopleList = Schemas['PeopleList'];
export type PersonPage = Schemas['PersonPage'];

export type SamePerson = Schemas['SameName']['people'][number];
export type NewPersonKind = 'student' | 'parent' | 'teacher';

/** Someone being added. The browser makes the ID once per form, so a repeated request never makes a second person. */
export interface NewPerson {
  readonly kind: NewPersonKind;
  readonly personId: string;
}
export const newPerson = (kind: NewPersonKind): NewPerson => ({
  kind,
  personId: crypto.randomUUID().replaceAll('-', ''),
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
