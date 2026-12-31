// The calendar's calls (T2.1, D-132).
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type Closures = Schemas['Closures'];
export type Closure = Closures['closures'][number];
export type ClosureResult = Schemas['ClosureResult'];
export type PlannedSessions = Schemas['PlannedClassSessions'];
export type PlannedSession = PlannedSessions['sessions'][number];

type Requests = Pick<Api, 'request'>;

export const readClosures = (api: Requests): Promise<ApiResult<Closures>> =>
  api.request<Closures>((client, init) => client.GET('/api/admin/closures', init));

/**
 * The form makes a new ID with every edit, so an ID in use means this very request arrived before, and only
 * its answer was lost.
 */
const unlessArrived = <T>(result: ApiResult<T>, data: T): ApiResult<T> =>
  !result.ok && result.failure.kind === 'problem' && result.failure.code === 'already_exists'
    ? { ok: true, data }
    : result;

export async function addClosure(
  api: Requests,
  body: Schemas['CreateClosureRequest'],
): Promise<ApiResult<ClosureResult>> {
  const result = await api.request<ClosureResult>((client, init) =>
    client.POST('/api/admin/closures', { ...init, body }),
  );
  return unlessArrived(result, { saved: true, submittedOn: null });
}

export const removeClosure = (api: Requests, closureId: string): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.DELETE('/api/admin/closures/{closureId}', { ...init, params: { path: { closureId } } }),
  );

export const readPlanned = (
  api: Requests,
  sectionId: string,
): Promise<ApiResult<PlannedSessions>> =>
  api.request<PlannedSessions>((client, init) =>
    client.GET('/api/admin/sections/{sectionId}/class-sessions', {
      ...init,
      params: { path: { sectionId } },
    }),
  );

export async function addSession(
  api: Requests,
  body: Schemas['AddClassSessionRequest'],
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/class-sessions', { ...init, body }),
  );
  return unlessArrived(result, null);
}

export const cancelSession = (
  api: Requests,
  body: Schemas['ClassSessionKey'],
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.POST('/api/admin/class-sessions/cancel', { ...init, body }),
  );

export const restoreSession = (
  api: Requests,
  body: Schemas['ClassSessionKey'],
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.POST('/api/admin/class-sessions/restore', { ...init, body }),
  );
