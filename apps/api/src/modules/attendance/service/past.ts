// What an admin reads about the classes that were (T2.3): those whose attendance is missing over the whole
// center, and one section's previous sessions. Nothing is stored about a missing session: it follows from the
// schedule, the closures and the enrolments, so it disappears as soon as someone deals with it.
import { addDays, centerDate, centerTime } from '@dar-alwaqar/shared';
import { AppError } from '../../../platform/http/problem.ts';
import {
  type ClassSession,
  readDaysAtCenter,
  readSectionUntil,
  windowOf,
} from '../../calendar/index.ts';
import { type DatedStay, staysIn, staysSince } from '../../enrollment/index.ts';
import { activeAmong, getPersonStatuses } from '../../people/index.ts';
import { sectionSchedule, sectionsSince } from '../../sections/index.ts';
import type { MissingAttendance, MissingSession, PastSessions } from '../model.ts';
import { createAttendanceRepository } from '../repository.ts';
import type { Deps } from './actor.ts';

const HOUR_MS = 3_600_000;
/**
 * A session is missing its attendance from two hours after its end. Only the last two days need the clock: a
 * class ends at midnight at the latest, and over two years the time zone's arithmetic is most of the work.
 */
const lateAt = (now: number) => {
  const yesterday = addDays(centerDate(now), -1);
  return ({ heldOn, endsMinute }: ClassSession): boolean =>
    heldOn < yesterday || centerTime(heldOn, endsMinute) + 2 * HOUR_MS <= now;
};
/** The home lists two weeks; what is older is counted there, and listed on its own page. */
const RECENT_DAYS = 14;
const MOST_OLDER = 100;
const PAGE = 20;
/**
 * A student is without a status when their enrolment was entered after the submission, which takes the whole
 * list. An hour more, for two requests at the same moment; the rows themselves then decide.
 */
const OVERLAP_MS = HOUR_MS;

const covers =
  (day: string) =>
  ({ startsOn, endsOn }: DatedStay): boolean =>
    startsOn <= day && (endsOn === null || endsOn > day);

/** The stays of students who have not been erased, by section. */
async function activeStays(deps: Deps, stays: readonly DatedStay[]) {
  const statuses = await getPersonStatuses(deps, [
    ...new Set(stays.map(({ studentId }) => studentId)),
  ]);
  return Map.groupBy(
    stays.filter(({ studentId }) => statuses.get(studentId) === 'active'),
    ({ sectionId }) => sectionId,
  );
}

/** How many students have no status in each submitted session, by its row. One read, or none. */
async function countWithoutStatus(
  deps: Deps,
  sessions: readonly { readonly session: ClassSession; readonly stays: readonly DatedStay[] }[],
  submittedAt: ReadonlyMap<string, number>,
): Promise<ReadonlyMap<string, number>> {
  const pairs = sessions.flatMap(({ session: { rowId, heldOn }, stays }) => {
    const sentAt = rowId === null ? undefined : submittedAt.get(rowId);
    if (rowId === null || sentAt === undefined) return [];
    return stays
      .filter((stay) => stay.createdAt > sentAt - OVERLAP_MS && covers(heldOn)(stay))
      .map(({ studentId }) => [rowId, studentId] as const);
  });
  const counts = new Map<string, number>();
  if (pairs.length === 0) return counts;
  for (const { sessionId } of await createAttendanceRepository(deps.db).unmarked(pairs)) {
    counts.set(sessionId, (counts.get(sessionId) ?? 0) + 1);
  }
  return counts;
}

const latestFirst = (
  one: Pick<ClassSession, 'heldOn' | 'startsMinute'>,
  other: Pick<ClassSession, 'heldOn' | 'startsMinute'>,
): number =>
  one.heldOn === other.heldOn
    ? other.startsMinute - one.startsMinute
    : one.heldOn < other.heldOn
      ? 1
      : -1;

/** From the first enrolment on: before it there was nobody to mark. A fixed number of reads. */
export async function missingAttendance(
  deps: Deps,
  range: 'recent' | 'older',
  now: number = Date.now(),
): Promise<MissingAttendance> {
  const today = centerDate(now);
  const everyone = await staysSince(deps, '');
  const first = everyone[0]?.startsOn;
  if (first === undefined || first > today) return { sessions: [], older: 0 };
  const [sections, days, staysOf] = await Promise.all([
    sectionsSince(deps, first),
    readDaysAtCenter(deps, first, today),
    activeStays(deps, everyone),
  ]);
  const isLate = lateAt(now);
  const ended = sections.flatMap((section) => {
    const stays = staysOf.get(section.id) ?? [];
    return stays.length === 0
      ? []
      : days
          .sessionsOf(section)
          .filter((session) => session.status !== 'cancelled' && isLate(session))
          .map((session) => ({ section, session, stays }));
  });
  const withoutStatus = await countWithoutStatus(deps, ended, days.submittedAt);
  const missing = ended
    .filter(({ session, stays }) =>
      session.status === 'submitted'
        ? withoutStatus.has(session.rowId ?? '')
        : stays.some(covers(session.heldOn)),
    )
    .map(
      ({ section, session }): MissingSession => ({
        sectionId: section.id,
        sectionName: section.name,
        heldOn: session.heldOn,
        startsMinute: session.startsMinute,
        endsMinute: session.endsMinute,
        withoutStatus: withoutStatus.get(session.rowId ?? '') ?? 0,
      }),
    )
    .sort(latestFirst);
  const border = addDays(today, -RECENT_DAYS);
  const older = missing.filter(({ heldOn }) => heldOn < border);
  return {
    sessions:
      range === 'older'
        ? older.slice(0, MOST_OLDER)
        : missing.filter(({ heldOn }) => heldOn >= border),
    older: older.length,
  };
}

/** A section's sessions that have begun, the latest first: about 20, and whole days. */
export async function pastSessions(
  deps: Deps,
  sectionId: string,
  before: string | undefined,
  now: number = Date.now(),
): Promise<PastSessions> {
  const section = await sectionSchedule(deps, sectionId);
  if (section === null) throw new AppError(404, 'not_found');
  const [{ sessions, submittedAt }, everyone] = await Promise.all([
    readSectionUntil(deps, { id: sectionId, slots: section.slots }, centerDate(now)),
    staysIn(deps, sectionId),
  ]);
  const begun = sessions
    .filter(
      (session) =>
        windowOf(session).opensAt <= now && (before === undefined || session.heldOn < before),
    )
    .sort(latestFirst);
  const last = begun[PAGE - 1]?.heldOn;
  const page = last === undefined ? begun : begun.filter(({ heldOn }) => heldOn >= last);
  const stays = (await activeStays(deps, everyone)).get(sectionId) ?? [];
  const repo = createAttendanceRepository(deps.db);
  const ids = page.flatMap(({ status, rowId }) =>
    status === 'submitted' && rowId !== null ? [rowId] : [],
  );
  const [withoutStatus, tally] = await Promise.all([
    countWithoutStatus(
      deps,
      page.map((session) => ({ session, stays })),
      submittedAt,
    ),
    repo.tally(ids, activeAmong(deps, repo.markedIn(ids))),
  ]);
  const count = new Map(
    tally.map(({ sessionId, status, students }) => [`${sessionId} ${status}`, students]),
  );
  const isLate = lateAt(now);
  return {
    sectionName: section.name,
    sessions: page.map((session) => {
      const { heldOn, startsMinute, endsMinute, status: state } = session;
      const students = stays.filter(covers(heldOn)).length;
      const marked = (status: 'absent' | 'late' | 'excused') =>
        count.get(`${session.rowId} ${status}`) ?? 0;
      return {
        heldOn,
        startsMinute,
        endsMinute,
        state,
        students,
        absent: marked('absent'),
        late: marked('late'),
        excused: marked('excused'),
        withoutStatus: withoutStatus.get(session.rowId ?? '') ?? 0,
        missing: state === 'open' && students > 0 && isLate(session),
      };
    }),
    older: page.length < begun.length && last !== undefined ? last : null,
  };
}
