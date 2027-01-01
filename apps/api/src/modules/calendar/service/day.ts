// The center's days over every section (T1.5, T2.2): what is closed, and each section's sessions.
import { type ClassSession, type Closure, type DatedSlot, sessionsOf } from '../model.ts';
import { createCalendarRepository } from '../repository.ts';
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
}

/** Two reads, whatever the number of sections. Both days are included. */
export async function readDaysAtCenter(deps: Deps, from: string, to: string): Promise<CenterDays> {
  const repo = createCalendarRepository(deps.db);
  const [closures, rows] = await Promise.all([
    repo.closuresIn(from, to),
    repo.sessionsBetween(from, to),
  ]);
  return {
    closures,
    sessionsOf: ({ id, slots }) =>
      sessionsOf(from, to, {
        slots,
        closures,
        rows: rows.filter(({ sectionId }) => sectionId === id),
      }),
  };
}

export interface DayAtCenter extends Pick<CenterDays, 'sessionsOf'> {
  /** The name of the closure this day is in, if there is one. */
  readonly closure: string | null;
}

export async function readDayAtCenter(deps: Deps, day: string): Promise<DayAtCenter> {
  const { closures, sessionsOf: sessions } = await readDaysAtCenter(deps, day, day);
  return { closure: closures[0]?.label ?? null, sessionsOf: sessions };
}
