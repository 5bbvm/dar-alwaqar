// The center's days over every section (T1.5, T2.2): what is closed, and each section's sessions.
import { centerTime } from '@dar-alwaqar/shared';
import {
  type ClassSession,
  type Closure,
  type DatedSlot,
  daysBetween,
  sessionsOf,
  sessionsOver,
} from '../model.ts';
import { createCalendarRepository, type StoredSession } from '../repository.ts';
import type { Deps } from './change.ts';

export interface SectionSlots {
  readonly id: string;
  readonly slots: readonly DatedSlot[];
}

export interface CenterDays {
  /** The closures with a day in the range. */
  readonly closures: readonly Closure[];
  /** The sessions of a section over the range, by day and start. */
  readonly sessionsOf: (section: SectionSlots) => ClassSession[];
  /** When the attendance of each stored session was submitted, by the row's ID. */
  readonly submittedAt: ReadonlyMap<string, number>;
}

const submissions = (rows: readonly StoredSession[]): ReadonlyMap<string, number> =>
  new Map(rows.flatMap(({ id, submittedAt }) => (submittedAt === null ? [] : [[id, submittedAt]])));

/** Two reads, whatever the number of sections. Both days are included. */
export async function readDaysAtCenter(deps: Deps, from: string, to: string): Promise<CenterDays> {
  const repo = createCalendarRepository(deps.db);
  const [closures, rows] = await Promise.all([
    repo.closuresIn(from, to),
    repo.sessionsBetween(from, to),
  ]);
  const everyDay = daysBetween(from, to);
  const ofSection = Map.groupBy(rows, ({ sectionId }) => sectionId);
  return {
    closures,
    sessionsOf: ({ id, slots }) =>
      sessionsOver(everyDay, { slots, closures, rows: ofSection.get(id) ?? [] }),
    submittedAt: submissions(rows),
  };
}

/** Every session one section had until this day, the day included (T2.3). `slots`: all it ever had. */
export async function readSectionUntil(
  deps: Deps,
  { id, slots }: SectionSlots,
  to: string,
): Promise<{ readonly sessions: ClassSession[] } & Pick<CenterDays, 'submittedAt'>> {
  const repo = createCalendarRepository(deps.db);
  const rows = await repo.sessionsOf(id, '', to);
  const [first] = [
    ...slots.map(({ validFrom }) => validFrom),
    ...rows.map(({ heldOn }) => heldOn),
  ].sort();
  if (first === undefined) return { sessions: [], submittedAt: new Map() };
  const closures = await repo.closuresIn(first, to);
  return {
    sessions: sessionsOf(first, to, { slots, closures, rows }),
    submittedAt: submissions(rows),
  };
}

/**
 * The first session of a section in these days, both included, that is not over, cancelled or submitted (T3.3); null
 * when there is none.
 */
export async function nextSession(
  deps: Deps,
  { id, slots }: SectionSlots,
  from: string,
  to: string,
  now: number,
): Promise<ClassSession | null> {
  const repo = createCalendarRepository(deps.db);
  const [closures, rows] = await Promise.all([
    repo.closuresIn(from, to),
    repo.sessionsOf(id, from, to),
  ]);
  return (
    sessionsOf(from, to, { slots, closures, rows })
      .filter(({ status }) => status === 'open')
      .filter(({ heldOn, endsMinute }) => centerTime(heldOn, endsMinute) > now)
      .sort(
        (one, other) =>
          one.heldOn.localeCompare(other.heldOn) || one.startsMinute - other.startsMinute,
      )[0] ?? null
  );
}

export interface DayAtCenter extends Pick<CenterDays, 'sessionsOf'> {
  /** The name of the closure this day is in, if there is one. */
  readonly closure: string | null;
}

export async function readDayAtCenter(deps: Deps, day: string): Promise<DayAtCenter> {
  const { closures, sessionsOf: sessions } = await readDaysAtCenter(deps, day, day);
  return { closure: closures[0]?.label ?? null, sessionsOf: sessions };
}
