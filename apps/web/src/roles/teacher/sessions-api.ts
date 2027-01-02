// The teacher's list of sessions, and its calls (T2.2).
import {
  type Ahead,
  type Requests,
  type SessionAt,
  sessionPart,
  timed,
} from '../../features/attendance/session-api.ts';
import type { ApiResult, Schemas } from '../../platform/api/client.ts';

export type Sessions = Schemas['TeacherSessions'] & Ahead;
export type ListedSession = Sessions['today'][number];

export const SESSIONS_PATH = '/sessions';
export const pathOf = (session: SessionAt): string =>
  `${SESSIONS_PATH}/${session.sectionId}/${sessionPart(session)}`;

/** A session, and the student who is evaluated in it (T2.4), by the address. */
export function sessionAt(
  path: string,
): (SessionAt & { readonly studentId: string | null }) | null {
  const parts =
    /^\/sessions\/([0-9a-f]{32})\/(\d{4}-\d{2}-\d{2})\/(\d{1,4})(?:\/([0-9a-f]{32}))?$/.exec(path);
  const [, sectionId, heldOn, start, studentId] = parts ?? [];
  return sectionId === undefined || heldOn === undefined || start === undefined
    ? null
    : { sectionId, heldOn, startsMinute: Number(start), studentId: studentId ?? null };
}

export const readSessions = async (api: Requests): Promise<ApiResult<Sessions>> =>
  timed(
    await api.request<Schemas['TeacherSessions']>((client, init) =>
      client.GET('/api/teacher/class-sessions', init),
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
