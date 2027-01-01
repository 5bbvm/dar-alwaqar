// The teacher's calls about sessions and attendance (T2.2).
import type { Api, ApiResult, Schemas } from '../../platform/api/client.ts';

type Requests = Pick<Api, 'request'>;
/** How far the server's clock is ahead of the device's, which may be wrong. */
interface Ahead {
  readonly aheadMs: number;
}
export type Sessions = Schemas['TeacherSessions'] & Ahead;
export type ListedSession = Sessions['today'][number];
export type SessionView = Schemas['SessionAttendance'] & Ahead;
export type Student = SessionView['students'][number];
export type Exceptions = Schemas['SubmitAttendanceRequest']['exceptions'];
export type Exception = Exceptions[number]['status'];

/** What names a session: a section never has two that start together. */
export interface SessionAt {
  readonly sectionId: string;
  readonly heldOn: string;
  readonly startsMinute: number;
}

export const SESSIONS_PATH = '/sessions';
export const pathOf = ({ sectionId, heldOn, startsMinute }: SessionAt): string =>
  `${SESSIONS_PATH}/${sectionId}/${heldOn}/${startsMinute}`;

export function sessionAt(path: string): SessionAt | null {
  const parts = /^\/sessions\/([0-9a-f]{32})\/(\d{4}-\d{2}-\d{2})\/(\d{1,4})$/.exec(path);
  const [, sectionId, heldOn, start] = parts ?? [];
  return sectionId === undefined || heldOn === undefined || start === undefined
    ? null
    : { sectionId, heldOn, startsMinute: Number(start) };
}

const timed = <T extends { readonly now: number }>(result: ApiResult<T>): ApiResult<T & Ahead> =>
  result.ok
    ? { ok: true, data: { ...result.data, aheadMs: result.data.now - Date.now() } }
    : result;

const at = ({ sectionId, heldOn, startsMinute }: SessionAt) => ({
  params: { path: { sectionId, heldOn, startsMinute } },
});

export const readSessions = async (api: Requests): Promise<ApiResult<Sessions>> =>
  timed(
    await api.request<Schemas['TeacherSessions']>((client, init) =>
      client.GET('/api/teacher/class-sessions', init),
    ),
  );

export const readSession = async (
  api: Requests,
  session: SessionAt,
): Promise<ApiResult<SessionView>> =>
  timed(
    await api.request<Schemas['SessionAttendance']>((client, init) =>
      client.GET('/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}', {
        ...init,
        ...at(session),
      }),
    ),
  );

export const sendAttendance = async (
  api: Requests,
  session: SessionAt,
  body: Schemas['SubmitAttendanceRequest'],
): Promise<ApiResult<SessionView>> =>
  timed(
    await api.request<Schemas['SessionAttendance']>((client, init) =>
      client.PUT('/api/teacher/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance', {
        ...init,
        ...at(session),
        body,
      }),
    ),
  );

export const cancelSession = (
  api: Requests,
  { sectionId, heldOn, startsMinute }: SessionAt,
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.POST('/api/teacher/class-sessions/cancel', {
      ...init,
      body: { sectionId, heldOn, startsMinute },
    }),
  );
