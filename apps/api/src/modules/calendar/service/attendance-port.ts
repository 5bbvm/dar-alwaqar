// What the attendance module needs from the calendar (T2.2): one session as it stands, and the statements that
// submit it. The calendar still writes every one of its rows.
import { sectionAtVersion, sectionSchedule } from '../../sections/index.ts';
import { type ClassSession, type SessionKey, sessionsOn } from '../model.ts';
import { type BatchStatement, createCalendarRepository } from '../repository.ts';
import type { Deps } from './change.ts';

export interface SessionInSection {
  readonly sectionName: string;
  /** The section's version at the reading: its schedule cannot have moved while it holds. */
  readonly version: number;
  readonly session: ClassSession;
  readonly submittedAt: number | null;
}

/** The session with this key, or null when the section, its schedule and the closures give none. */
export async function findSession(deps: Deps, key: SessionKey): Promise<SessionInSection | null> {
  const repo = createCalendarRepository(deps.db);
  const { sectionId, heldOn, startsMinute } = key;
  // First, so its version is never newer than the rows: what changes after it stops the batch.
  const section = await sectionSchedule(deps, sectionId);
  if (section === null) return null;
  const [closures, rows] = await Promise.all([
    repo.closuresIn(heldOn, heldOn),
    repo.sessionsOf(sectionId, heldOn, heldOn),
  ]);
  const session = sessionsOn(heldOn, { slots: section.slots, closures, rows }).find(
    (candidate) => candidate.startsMinute === startsMinute,
  );
  if (session === undefined) return null;
  return {
    sectionName: section.name,
    version: section.version,
    session,
    submittedAt: rows.find(({ id }) => id === session.rowId)?.submittedAt ?? null,
  };
}

/** The section, day and start of each of these sessions, which all have a row (T3.1). */
export async function sessionsById(
  deps: Deps,
  ids: readonly string[],
): Promise<ReadonlyMap<string, SessionKey>> {
  const rows = await createCalendarRepository(deps.db).keysOf(ids);
  return new Map(rows.map(({ id, ...key }) => [id, key]));
}

/** Conditions for the batch that submits: the session is still as it was read, and has no attendance. */
export function stillToSubmit(
  deps: Deps,
  key: SessionKey,
  { version }: SessionInSection,
): BatchStatement[] {
  const repo = createCalendarRepository(deps.db);
  return [
    sectionAtVersion(deps, key.sectionId, version),
    repo.openFrom({ startsOn: key.heldOn, endsOn: key.heldOn }),
    repo.stillOpen(key),
  ];
}

/**
 * Marks the session as submitted. It does not move the section's version: schedule edits start tomorrow, and
 * closures, cancellations and other submissions look at the row itself.
 */
export const submitSession = (
  deps: Deps,
  id: string,
  key: SessionKey,
  { session }: SessionInSection,
  now: number,
): BatchStatement =>
  createCalendarRepository(deps.db).submitSession(id, key, session.endsMinute, now);
