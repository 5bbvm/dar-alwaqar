// One day at the center, over every section (T1.5): whether it is closed, and each section's sessions.
import { type ClassSession, type DatedSlot, sessionsOn } from '../model.ts';
import { createCalendarRepository } from '../repository.ts';
import type { Deps } from './change.ts';

export interface DayAtCenter {
  /** The name of the closure this day is in, if there is one. */
  readonly closure: string | null;
  /** The sessions of a section on this day, by their start. */
  readonly sessionsOf: (section: {
    readonly id: string;
    readonly slots: readonly DatedSlot[];
  }) => ClassSession[];
}

/** Two reads, whatever the number of sections. */
export async function readDayAtCenter(deps: Deps, day: string): Promise<DayAtCenter> {
  const repo = createCalendarRepository(deps.db);
  const [closures, rows] = await Promise.all([repo.closuresIn(day, day), repo.sessionsOnDay(day)]);
  return {
    closure: closures[0]?.label ?? null,
    sessionsOf: ({ id, slots }) =>
      sessionsOn(day, { slots, closures, rows: rows.filter(({ sectionId }) => sectionId === id) }),
  };
}
