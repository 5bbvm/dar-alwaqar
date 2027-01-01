// Extra, cancelled and restored class sessions (T2.1), by an admin; a teacher cancels their own (T2.2). The section's version holds its schedule
// still between the reading and the write. Every change here moves the version too, so a schedule edit that did
// not see it is refused.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry } from '../../audit/index.ts';
import {
  sectionAtVersion,
  sectionSchedule,
  teachesSection,
  touchSection,
} from '../../sections/index.ts';
import {
  type AddSessionRequest,
  type ClassSession,
  isOpenAt,
  MAX_DAYS_AHEAD,
  MAX_DAYS_BACK,
  overlaps,
  type PlannedSession,
  type SessionKey,
  sessionsOn,
  windowOf,
} from '../model.ts';
import { type CalendarRepository, createCalendarRepository } from '../repository.ts';
import { change, type Deps, invalid, type Scope } from './change.ts';

interface Day {
  readonly version: number;
  readonly closed: boolean;
  readonly sessions: readonly ClassSession[];
}

/**
 * What the section has on this day. 404 when there is no such section. An archived one keeps its past: nothing is
 * added to it, but a class it had can still be marked as not held, or as held after all (T2.3).
 */
async function readDay(
  deps: Deps,
  repo: CalendarRepository,
  { sectionId, heldOn }: SessionKey,
  archivedToo = false,
): Promise<Day> {
  const [section, closures, rows] = await Promise.all([
    sectionSchedule(deps, sectionId),
    repo.closuresIn(heldOn, heldOn),
    repo.sessionsOf(sectionId, heldOn, heldOn),
  ]);
  if (section === null) throw new AppError(404, 'not_found');
  if (section.status === 'archived' && !archivedToo) throw new AppError(409, 'stale_version');
  return {
    version: section.version,
    closed: closures.length > 0,
    sessions: sessionsOn(heldOn, { slots: section.slots, closures, rows }),
  };
}

/** What differs from the weekly schedule from today on: the extra and the cancelled sessions. */
export async function listPlanned(
  deps: Deps,
  sectionId: string,
  now: number = Date.now(),
): Promise<PlannedSession[]> {
  const repo = createCalendarRepository(deps.db);
  const today = centerDate(now);
  const [section, rows] = await Promise.all([
    sectionSchedule(deps, sectionId),
    repo.sessionsFrom(sectionId, today),
  ]);
  if (section === null) throw new AppError(404, 'not_found');
  const last = rows.at(-1)?.heldOn;
  if (last === undefined) return [];
  const extra = new Set(rows.filter(({ kind }) => kind === 'extra').map(({ id }) => id));
  const calendar = { slots: section.slots, closures: await repo.closuresIn(today, last), rows };
  return [...new Set(rows.map(({ heldOn }) => heldOn))]
    .flatMap((day) => sessionsOn(day, calendar))
    .map(({ heldOn, startsMinute, endsMinute, status, rowId }) => ({
      heldOn,
      startsMinute,
      endsMinute,
      extra: rowId !== null && extra.has(rowId),
      cancelled: status === 'cancelled',
    }))
    .filter((session) => session.extra || session.cancelled);
}

const about = (
  action: 'class_session.added' | 'class_session.cancelled' | 'class_session.restored',
  caller: Principal,
  { sectionId, heldOn, startsMinute }: SessionKey,
  now: number,
) =>
  ({
    action,
    actorId: caller.personId,
    subjectId: sectionId,
    occurredAt: now,
    details: { heldOn, startsMinute },
  }) as const;

/** The conditions of every change of one session: the schedule as it was read, and the center open. */
const unchanged = (
  deps: Deps,
  repo: CalendarRepository,
  { sectionId, heldOn }: SessionKey,
  { version }: Day,
) => [
  sectionAtVersion(deps, sectionId, version),
  repo.openFrom({ startsOn: heldOn, endsOn: heldOn }),
];

export async function addSession(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  request: AddSessionRequest,
  now: number = Date.now(),
): Promise<void> {
  const { sessionId, sectionId, heldOn } = request;
  const today = centerDate(now);
  if (heldOn < addDays(today, -MAX_DAYS_BACK) || heldOn > addDays(today, MAX_DAYS_AHEAD)) {
    throw invalid('heldOn');
  }
  await change(deps, caller, async (repo, live) => {
    const unknown = repo.unknownSession(sessionId);
    const day = await readDay(deps, repo, request);
    if (!(await repo.holds(unknown))) throw new AppError(409, 'already_exists');
    if (day.closed) throw new AppError(409, 'center_closed');
    // A cancelled session keeps its time: undoing the cancellation must stay possible.
    if (day.sessions.some((session) => overlaps(session, request))) {
      throw new AppError(409, 'session_overlap');
    }
    return [
      auditEntry(scope, about('class_session.added', caller, request, now), {
        subject: repo.subjectWhile(
          sectionId,
          repo.all([unknown, repo.unstored(request), ...unchanged(deps, repo, request, day), live]),
        ),
      }),
      repo.addSession(request, now),
      touchSection(deps, sectionId, now),
    ];
  });
}

/** An admin cancels any session; a teacher, one of a section they are assigned to, in its window. */
const cancel =
  (role: 'admin' | 'teacher') =>
  async (
    deps: Deps,
    scope: Scope,
    caller: Principal,
    key: SessionKey,
    now: number = Date.now(),
  ): Promise<void> => {
    const plan: Parameters<typeof change>[2] = async (repo, live) => {
      const allowed =
        role === 'admin' ? [] : [teachesSection(deps, key.sectionId, caller.personId)];
      for (const condition of allowed) {
        if (!(await repo.holds(condition))) throw new AppError(404, 'not_found');
      }
      const day = await readDay(deps, repo, key, true);
      const session = day.sessions.find(({ startsMinute }) => startsMinute === key.startsMinute);
      // The page was opened before a closure or another schedule.
      if (session === undefined) throw new AppError(409, 'stale_version');
      if (session.status === 'submitted') throw new AppError(409, 'session_submitted');
      if (session.status === 'cancelled') return null;
      if (role === 'teacher' && !isOpenAt(windowOf(session), now)) {
        throw new AppError(409, 'session_not_open');
      }
      return [
        auditEntry(scope, about('class_session.cancelled', caller, key, now), {
          subject: repo.subjectWhile(
            key.sectionId,
            repo.all([...unchanged(deps, repo, key, day), repo.stillOpen(key), ...allowed, live]),
          ),
        }),
        repo.cancelSession(randomId(), key, session.endsMinute, now),
        touchSection(deps, key.sectionId, now),
      ];
    };
    await change(deps, caller, plan, role);
  };

export const cancelSession = cancel('admin');
export const cancelOwnSession = cancel('teacher');

/** Undoes a cancellation, unless a closure or another schedule has taken the session's place. */
export async function restoreSession(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  key: SessionKey,
  now: number = Date.now(),
): Promise<void> {
  await change(deps, caller, async (repo, live) => {
    const day = await readDay(deps, repo, key, true);
    const session = day.sessions.find(({ startsMinute }) => startsMinute === key.startsMinute);
    if (session === undefined) throw new AppError(409, 'session_not_restorable');
    if (session.status === 'submitted') throw new AppError(409, 'session_submitted');
    // Open: nothing was cancelled, or another admin restored it.
    if (session.status === 'open' || session.rowId === null) return null;
    // Whoever restored it first moved the version.
    return [
      auditEntry(scope, about('class_session.restored', caller, key, now), {
        subject: repo.subjectWhile(
          key.sectionId,
          repo.all([...unchanged(deps, repo, key, day), live]),
        ),
      }),
      repo.restoreSession(session.rowId),
      touchSection(deps, key.sectionId, now),
    ];
  });
}
