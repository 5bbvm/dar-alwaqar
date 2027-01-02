// The admin's calls about missing attendance and previous sessions (T2.3).
import {
  type Requests,
  type SessionAt,
  sessionPart,
} from '../../../features/attendance/session-api.ts';
import type { ApiResult, Schemas } from '../../../platform/api/client.ts';

export type Missing = Schemas['MissingAttendance'];
export type MissingSession = Missing['sessions'][number];
export type PastSessions = Schemas['PastClassSessions'];
export type PastSession = PastSessions['sessions'][number];

export const pastPath = (sectionId: string): string => `/sections/${sectionId}/sessions`;
export const sessionPath = (at: SessionAt): string =>
  `${pastPath(at.sectionId)}/${sessionPart(at)}`;

/** A section's previous sessions, or one session, by the address; null when it is neither. */
export function pastAt(path: string): { sectionId: string; session: SessionAt | null } | null {
  const parts = /^\/sections\/([0-9a-f]{32})\/sessions(?:\/(\d{4}-\d{2}-\d{2})\/(\d{1,4}))?$/.exec(
    path,
  );
  const [, sectionId, heldOn, start] = parts ?? [];
  if (sectionId === undefined) return null;
  const session = heldOn === undefined ? null : { sectionId, heldOn, startsMinute: Number(start) };
  return { sectionId, session };
}

export const readMissing = (
  api: Requests,
  range: 'recent' | 'older',
): Promise<ApiResult<Missing>> =>
  api.request<Missing>((client, init) =>
    client.GET('/api/admin/missing-attendance', { ...init, params: { query: { range } } }),
  );

export const readPast = (
  api: Requests,
  sectionId: string,
  before: string | null,
): Promise<ApiResult<PastSessions>> =>
  api.request<PastSessions>((client, init) =>
    client.GET('/api/admin/sections/{sectionId}/past-class-sessions', {
      ...init,
      params: { path: { sectionId }, query: before === null ? {} : { before } },
    }),
  );
