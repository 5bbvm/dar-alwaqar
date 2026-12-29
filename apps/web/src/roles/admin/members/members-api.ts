// The calls about the admins themselves (T1.3c, D-124, D-127).
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';
import { useRead } from '../queries.tsx';

type Requests = Pick<Api, 'request'>;
export type Member = Schemas['AdminMembers']['admins'][number];

const at = (personId: string) => ({ params: { path: { personId } } });

/** Every admin, disabled ones too. One copy, for the settings page and for adding one. */
export const useMembers = (api: Requests) =>
  useRead<Schemas['AdminMembers']>('admin-members', () =>
    api.request<Schemas['AdminMembers']>((client, init) =>
      client.GET('/api/admin/admins/members', init),
    ),
  );

export const addAdmin = (
  api: Requests,
  body: Schemas['AddAdminRequest'],
): Promise<ApiResult<Schemas['AdminSlip']>> =>
  api.request<Schemas['AdminSlip']>((client, init) =>
    client.POST('/api/admin/admins', { ...init, body }),
  );

export const reissueAdmin = (
  api: Requests,
  personId: string,
): Promise<ApiResult<Schemas['AdminSlip']>> =>
  api.request<Schemas['AdminSlip']>((client, init) =>
    client.POST('/api/admin/admins/{personId}/reissue', { ...init, ...at(personId) }),
  );

export const promoteAdmin = (
  api: Requests,
  personId: string,
): Promise<ApiResult<Schemas['AdminSetupCode']>> =>
  api.request<Schemas['AdminSetupCode']>((client, init) =>
    client.POST('/api/admin/admins/{personId}/promote', { ...init, ...at(personId) }),
  );

export const setAdminEnabled = (
  api: Requests,
  personId: string,
  enabled: boolean,
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    enabled
      ? client.POST('/api/admin/admins/{personId}/enable', { ...init, ...at(personId) })
      : client.POST('/api/admin/admins/{personId}/disable', { ...init, ...at(personId) }),
  );

export const removeAdmin = (api: Requests, personId: string): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.DELETE('/api/admin/admins/{personId}', { ...init, ...at(personId) }),
  );
