// The calls about one session's attendance (T2.2, T2.3). A teacher and an admin have the same ones, each under
// their own address.
import type { Api, ApiResult, Schemas } from '../../platform/api/client.ts';

export type Requests = Pick<Api, 'request'>;
/** How far the server's clock is ahead of the device's, which may be wrong. */
export interface Ahead {
  readonly aheadMs: number;
}
export const timed = <T extends { readonly now: number }>(
  result: ApiResult<T>,
): ApiResult<T & Ahead> =>
  result.ok
    ? { ok: true, data: { ...result.data, aheadMs: result.data.now - Date.now() } }
    : result;

type Answer = Schemas['SessionAttendance'];
export type SessionView = Answer & Ahead;
export type Student = SessionView['students'][number];
export type Exceptions = Schemas['SubmitAttendanceRequest']['exceptions'];
export type Exception = Exceptions[number]['status'];
export type Status = Schemas['CorrectAttendanceRequest']['status'];

/** What names a session: a section never has two that start together. */
export interface SessionAt {
  readonly sectionId: string;
  readonly heldOn: string;
  readonly startsMinute: number;
}

/** The end of a session's address in the app. */
export const sessionPart = ({ heldOn, startsMinute }: Omit<SessionAt, 'sectionId'>): string =>
  `${heldOn}/${startsMinute}`;

const key = ({ sectionId, heldOn, startsMinute }: SessionAt) => ({
  sectionId,
  heldOn,
  startsMinute,
});

export interface AttendanceCalls {
  readonly read: (at: SessionAt) => Promise<ApiResult<SessionView>>;
  readonly send: (
    at: SessionAt,
    body: Schemas['SubmitAttendanceRequest'],
  ) => Promise<ApiResult<SessionView>>;
  /** From the version the page shows, so a colleague's correction is never overwritten unseen. */
  readonly correct: (
    at: SessionAt,
    student: Pick<Student, 'studentId' | 'version'>,
    status: Status,
  ) => Promise<ApiResult<SessionView>>;
}

export const attendanceCalls = (api: Requests, role: 'teacher' | 'admin'): AttendanceCalls => ({
  read: async (at) =>
    timed(
      await api.request<Answer>((client, init) =>
        client.GET(`/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}`, {
          ...init,
          params: { path: key(at) },
        }),
      ),
    ),
  send: async (at, body) =>
    timed(
      await api.request<Answer>((client, init) =>
        client.PUT(`/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance`, {
          ...init,
          params: { path: key(at) },
          body,
        }),
      ),
    ),
  correct: async (at, { studentId, version }, status) =>
    timed(
      await api.request<Answer>((client, init) =>
        client.PATCH(
          `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/attendance/{studentId}`,
          { ...init, params: { path: { ...key(at), studentId } }, body: { status, version } },
        ),
      ),
    ),
});
