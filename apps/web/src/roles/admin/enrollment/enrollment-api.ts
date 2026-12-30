// The calls about a student's section (T1.4, D-124, D-129).
import type { Api, ApiResult, Schemas } from '../../../platform/api/client.ts';
import { type PersonPage, readPerson } from '../people/people-api.ts';

/** One stay in a section, as the person page has it. `endsOn` is the first day after it. */
export type Stay = PersonPage['enrollments'][number];
type NewStay = Schemas['EnrollmentRequest'];
type Requests = Pick<Api, 'request'>;

export const refusedWith = (result: ApiResult<null>, code: string): boolean =>
  !result.ok && result.failure.kind === 'problem' && result.failure.code === code;

/**
 * An earlier try may have been saved although its answer was lost: the refusal is none when the student's
 * file already says what was asked. When it says something else, the page is out of date.
 */
async function unlessDone(
  api: Requests,
  studentId: string,
  result: ApiResult<null>,
  code: 'already_exists' | 'stale_version',
  done: (stay: Stay) => boolean,
): Promise<ApiResult<null>> {
  if (result.ok || result.failure.kind !== 'problem' || !refusedWith(result, code)) return result;
  const now = await readPerson(api, studentId);
  if (!now.ok) return now;
  if (now.data.enrollments.some(done)) return { ok: true, data: null };
  return { ok: false, failure: { ...result.failure, code: 'stale_version' } };
}

const sameAs =
  ({ enrollmentId, sectionId, startsOn }: NewStay) =>
  (stay: Stay): boolean =>
    stay.enrollmentId === enrollmentId &&
    stay.sectionId === sectionId &&
    stay.startsOn === startsOn &&
    stay.endsOn === null;

export async function enroll(
  api: Requests,
  studentId: string,
  body: NewStay,
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/students/{studentId}/enrollments', {
      ...init,
      params: { path: { studentId } },
      body,
    }),
  );
  return unlessDone(api, studentId, result, 'already_exists', sameAs(body));
}

export async function transfer(
  api: Requests,
  studentId: string,
  enrollmentId: string,
  body: NewStay,
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/students/{studentId}/enrollments/{enrollmentId}/transfer', {
      ...init,
      params: { path: { studentId, enrollmentId } },
      body,
    }),
  );
  return unlessDone(api, studentId, result, 'already_exists', sameAs(body));
}

export async function endStay(
  api: Requests,
  studentId: string,
  { enrollmentId, startsOn }: Stay,
  endsOn: string,
): Promise<ApiResult<null>> {
  const result = await api.request<null>((client, init) =>
    client.POST('/api/admin/students/{studentId}/enrollments/{enrollmentId}/end', {
      ...init,
      params: { path: { studentId, enrollmentId } },
      body: { endsOn },
    }),
  );
  if (!refusedWith(result, 'stale_version')) return result;
  const now = await readPerson(api, studentId);
  if (!now.ok) return now;
  const stay = now.data.enrollments.find((one) => one.enrollmentId === enrollmentId);
  // A stay that covers no day is not in the file.
  const same = stay === undefined ? endsOn === startsOn : stay.endsOn === endsOn;
  // Another admin's transfer ends it too, and leaves the student in another section.
  const done = same && now.data.enrollments.every((one) => one.endsOn !== null);
  return done ? { ok: true, data: null } : result;
}
