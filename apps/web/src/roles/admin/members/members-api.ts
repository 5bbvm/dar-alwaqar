// The calls about the admins themselves (T1.3c, D-124, D-127).
import type { Api, ApiResult, PeerReset, Schemas } from '../../../platform/api/client.ts';
import { useRead } from '../queries.tsx';

type Requests = Pick<Api, 'request'>;
export type Member = Schemas['AdminMembers']['admins'][number];

const at = (personId: string) => ({ params: { path: { personId } } });

const readMembers = (api: Requests): Promise<ApiResult<Schemas['AdminMembers']>> =>
  api.request<Schemas['AdminMembers']>((client, init) =>
    client.GET('/api/admin/admins/members', init),
  );

/** Every admin, disabled ones too. One copy, for the settings page and for adding one. */
export const useMembers = (api: Requests) =>
  useRead<Schemas['AdminMembers']>('admin-members', () => readMembers(api));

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

/** Someone who is an admin already is `already_exists`: an earlier try was carried out, or another admin's. */
export const promoteAdmin = async (
  api: Requests,
  personId: string,
): Promise<ApiResult<PeerReset>> => {
  const result = await api.request<Schemas['AdminSetupCode']>((client, init) =>
    client.POST('/api/admin/admins/{personId}/promote', { ...init, ...at(personId) }),
  );
  if (result.ok) {
    const { enrolmentCode, enrolmentCodeExpiresAt } = result.data;
    return { ok: true, data: { enrolmentCode, expiresAt: enrolmentCodeExpiresAt } };
  }
  const { failure } = result;
  if (failure.kind !== 'problem' || failure.code !== 'stale_version') return result;
  const now = await readMembers(api);
  if (!now.ok) return now;
  if (!now.data.admins.some((admin) => admin.personId === personId)) return result;
  return { ok: false, failure: { ...failure, code: 'already_exists' } };
};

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
