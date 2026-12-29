// The sections' calls (T1.2, D-124).
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';

export type SectionList = Schemas['SectionList'];
export type SectionPage = Schemas['SectionPage'];
export type Slot = SectionPage['timetable']['current'][number];
export type ClashResult = Schemas['SectionClashResult'];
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

/** The browser made the ID, so a section that has it already is this one. */
export async function createSection(
  api: Requests,
  body: Schemas['CreateSectionRequest'],
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/sections', { ...init, body }),
  );
  return isProblem(result, 'already_exists') ? { ok: true, data: null } : result;
}

export async function updateSection(
  api: Requests,
  sectionId: string,
  body: Schemas['UpdateSectionRequest'],
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.PUT('/api/admin/sections/{sectionId}', { ...init, ...at(sectionId), body }),
  );
  const same = (now: SectionPage): boolean =>
    now.status === 'active' &&
    now.name === body.name &&
    now.gender === body.gender &&
    now.groupLink === body.groupLink;
  return unlessDone(api, sectionId, result, same, null);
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
): Promise<ApiResult<ClashResult>> {
  const result = await api.request<ClashResult>((client, init) =>
    client.PUT('/api/admin/sections/{sectionId}/schedule', { ...init, ...at(sectionId), body }),
  );
  const same = ({ timetable: { current, upcoming, earliestStart } }: SectionPage): boolean =>
    upcoming === null
      ? body.from < earliestStart && sameSlots(current, body.slots)
      : upcoming.from === body.from && sameSlots(upcoming.slots, body.slots);
  return unlessDone(api, sectionId, result, same, { saved: true, clashes: [] });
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
