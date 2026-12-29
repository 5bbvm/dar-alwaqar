// The people pages' calls (T1.3a, D-124). A name typed to search travels in the body, never in an address.
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type PeopleKind = Schemas['ListPeopleRequest']['list'];
export type PeopleList = Schemas['PeopleList'];
export type PersonPage = Schemas['PersonPage'];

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
