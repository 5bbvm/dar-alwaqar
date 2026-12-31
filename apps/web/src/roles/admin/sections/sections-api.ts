// The sections' calls (T1.2, D-124).
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type SectionList = Schemas['SectionList'];
export type SectionPage = Schemas['SectionPage'];
export type Slot = SectionPage['timetable']['current'][number];
export type ClashResult = Schemas['SectionClashResult'];
export type ScheduleResult = Schemas['SectionScheduleResult'];
export type VoidedSession = ScheduleResult['voided'][number];
export type Clash = ClashResult['clashes'][number];

type Requests = Pick<Api, 'request'>;
const at = (sectionId: string) => ({ params: { path: { sectionId } } });

export const readSections = (api: Requests): Promise<ApiResult<SectionList>> =>
  api.request<SectionList>((client, init) => client.GET('/api/admin/sections', init));

export const readSection = (api: Requests, sectionId: string): Promise<ApiResult<SectionPage>> =>
  api.request<SectionPage>((client, init) =>
    client.GET('/api/admin/sections/{sectionId}', { ...init, ...at(sectionId) }),
  );

const isProblem = (result: ApiResult<unknown>, code: string): boolean =>
  !result.ok && result.failure.kind === 'problem' && result.failure.code === code;

/**
 * An earlier try may have been saved although its answer was lost: a conflict is none when the section is
 * already as asked.
 */
async function unlessDone<T>(
  api: Requests,
  sectionId: string,
  result: ApiResult<T>,
  done: (section: SectionPage) => boolean,
  data: T,
): Promise<ApiResult<T>> {
  if (!isProblem(result, 'stale_version')) return result;
  const now = await readSection(api, sectionId);
  if (!now.ok) return now;
  return done(now.data) ? { ok: true, data } : result;
}

const holds = (
  now: SectionPage,
  asked: Schemas['CreateSectionRequest'] | Schemas['UpdateSectionRequest'],
) =>
  now.status === 'active' &&
  now.name === asked.name &&
  now.gender === asked.gender &&
  now.groupLink === asked.groupLink;

/**
 * The browser made the ID, so a section that has it already is this one, from a try whose answer was lost.
 * What the admin changed in the form since then is saved as a correction.
 */
export async function createSection(
  api: Requests,
  body: Schemas['CreateSectionRequest'],
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/sections', { ...init, body }),
  );
  if (!isProblem(result, 'already_exists')) return result;
  const now = await readSection(api, body.sectionId);
  if (!now.ok) return now;
  if (holds(now.data, body)) return { ok: true, data: null };
  const { name, gender, groupLink } = body;
  // From the version it was created at: a later one is another admin's, and the server says so.
  return updateSection(api, body.sectionId, { name, gender, groupLink, version: 1 });
}

export async function updateSection(
  api: Requests,
  sectionId: string,
  body: Schemas['UpdateSectionRequest'],
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.PUT('/api/admin/sections/{sectionId}', { ...init, ...at(sectionId), body }),
  );
  return unlessDone(api, sectionId, result, (now) => holds(now, body), null);
}

export async function archiveSection(
  api: Requests,
  sectionId: string,
  version: number,
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/sections/{sectionId}/archive', {
      ...init,
      ...at(sectionId),
      body: { version },
    }),
  );
  return unlessDone(api, sectionId, result, (now) => now.status === 'archived', null);
}

const sameSlots = (one: readonly Slot[], other: readonly Slot[]): boolean => {
  const inOrder = (slots: readonly Slot[]) =>
    slots.map((slot) => `${slot.weekday} ${slot.startsMinute} ${slot.endsMinute}`).sort();
  return inOrder(one).join() === inOrder(other).join();
};

export async function saveSchedule(
  api: Requests,
  sectionId: string,
  body: Schemas['SectionScheduleRequest'],
): Promise<ApiResult<ScheduleResult>> {
  const result = await api.request<ScheduleResult>((client, init) =>
    client.PUT('/api/admin/sections/{sectionId}/schedule', { ...init, ...at(sectionId), body }),
  );
  const same = ({ timetable: { current, upcoming, earliestStart } }: SectionPage): boolean =>
    upcoming === null
      ? body.from < earliestStart && sameSlots(current, body.slots)
      : upcoming.from === body.from && sameSlots(upcoming.slots, body.slots);
  return unlessDone(api, sectionId, result, same, { saved: true, clashes: [], voided: [] });
}

export const assignTeacher = (
  api: Requests,
  sectionId: string,
  teacherId: string,
  acceptClashes: boolean,
): Promise<ApiResult<ClashResult>> =>
  api.request<ClashResult>((client, init) =>
    client.PUT('/api/admin/sections/{sectionId}/teachers/{teacherId}', {
      ...init,
      params: { path: { sectionId, teacherId } },
      body: { acceptClashes },
    }),
  );

export const removeTeacher = (
  api: Requests,
  sectionId: string,
  teacherId: string,
): Promise<ApiResult<null>> =>
  api.request<null>((client, init) =>
    client.DELETE('/api/admin/sections/{sectionId}/teachers/{teacherId}', {
      ...init,
      params: { path: { sectionId, teacherId } },
    }),
  );
