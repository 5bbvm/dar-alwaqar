// Extra, cancelled and restored class sessions (T2.1), by an admin. The section's version holds its schedule
// still between the reading and the write. What adds a session at new hours also moves the version, so a
// schedule edit that did not see it is refused.
import { addDays, centerDate } from '@dar-alwaqar/shared';
import { randomId } from '../../../platform/crypto/tokens.ts';
import type { Principal } from '../../../platform/http/principal.ts';
import { AppError } from '../../../platform/http/problem.ts';
import { auditEntry } from '../../audit/index.ts';
import { sectionAtVersion, sectionSchedule, touchSection } from '../../sections/index.ts';
import {
  type AddSessionRequest,
  type ClassSession,
  MAX_DAYS_AHEAD,
  MAX_DAYS_BACK,
  overlaps,
  type SessionKey,
  type SessionRow,
  sessionsOn,
} from '../model.ts';
import type { CalendarRepository } from '../repository.ts';
import { change, type Deps, invalid, type Scope } from './change.ts';

interface Day {
  readonly version: number;
  readonly archived: boolean;
  readonly closed: boolean;
  readonly sessions: readonly ClassSession[];
  readonly rows: readonly SessionRow[];
}

/** What the section has on this day. 404 when there is no such section. */
async function readDay(
  deps: Deps,
  repo: CalendarRepository,
  { sectionId, heldOn }: SessionKey,
): Promise<Day> {
  const [section, closures, rows] = await Promise.all([
    sectionSchedule(deps, sectionId),
    repo.closuresIn(heldOn, heldOn),
    repo.sessionsOf(sectionId, heldOn, heldOn),
  ]);
  if (section === null) throw new AppError(404, 'not_found');
  return {
    version: section.version,
    archived: section.status === 'archived',
    closed: closures.length > 0,
    sessions: sessionsOn(heldOn, { slots: section.slots, closures, rows }),
    rows,
  };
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
    if (day.archived) throw new AppError(409, 'stale_version');
    if (day.closed) throw new AppError(409, 'center_closed');
    // A cancelled session keeps its time: undoing the cancellation must stay possible.
    if (day.sessions.some((session) => overlaps(session, request))) {
      throw new AppError(409, 'session_overlap');
    }
    return [
      auditEntry(scope, about('class_session.added', caller, request, now), {
        subject: repo.subjectWhile(
          sectionId,
          repo.all([unknown, ...unchanged(deps, repo, request, day), live]),
        ),
      }),
      ...repo.addSession(request, now),
      touchSection(deps, sectionId, now),
    ];
  });
}

export async function cancelSession(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  key: SessionKey,
  now: number = Date.now(),
): Promise<void> {
  await change(deps, caller, async (repo, live) => {
    const day = await readDay(deps, repo, key);
    const session = day.sessions.find(({ startsMinute }) => startsMinute === key.startsMinute);
    // The page was opened before a closure or another schedule.
    if (session === undefined) throw new AppError(409, 'stale_version');
    if (session.status === 'submitted') throw new AppError(409, 'session_submitted');
    if (session.status === 'cancelled') return null;
    return [
      auditEntry(scope, about('class_session.cancelled', caller, key, now), {
        subject: repo.subjectWhile(
          key.sectionId,
          repo.all([...unchanged(deps, repo, key, day), repo.stillOpen(key), live]),
        ),
      }),
      repo.cancelSession(randomId(), key, session.endsMinute, now),
    ];
  });
}

/** Undoes a cancellation, unless a closure or another schedule has taken the session's place. */
export async function restoreSession(
  deps: Deps,
  scope: Scope,
  caller: Principal,
  key: SessionKey,
  now: number = Date.now(),
): Promise<void> {
  await change(deps, caller, async (repo, live) => {
    const day = await readDay(deps, repo, key);
    const row = day.rows.find(({ startsMinute }) => startsMinute === key.startsMinute);
    if (row === undefined) {
      if (day.sessions.some(({ startsMinute }) => startsMinute === key.startsMinute)) return null;
      throw new AppError(409, 'stale_version');
    }
    if (row.status === 'submitted') throw new AppError(409, 'session_submitted');
    if (row.status === 'open') return null;
    const session = day.sessions.find(({ rowId }) => rowId === row.id);
    if (
      session === undefined ||
      day.sessions.some((other) => other !== session && overlaps(other, session))
    ) {
      throw new AppError(409, 'session_not_restorable');
    }
    // Whoever restored it first moved the version.
    return [
      auditEntry(scope, about('class_session.restored', caller, key, now), {
        subject: repo.subjectWhile(
          key.sectionId,
          repo.all([...unchanged(deps, repo, key, day), live]),
        ),
      }),
      repo.restoreSession(row.id),
      touchSection(deps, key.sectionId, now),
    ];
  });
}
