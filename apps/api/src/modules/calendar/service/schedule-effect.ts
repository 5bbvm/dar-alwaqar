// What a new schedule, or none, does to the stored sessions (T2.1): the sections module asks through its port,
// because the calendar is above it. Every change of a session moves the section's version, so what was read here
// still holds in the batch. Submitting does not: a new schedule starts tomorrow (D-134).
import type { ScheduleEffect, VoidedSession } from '../../sections/index.ts';
import { overlaps, type SessionRow, sessionsOn, slotsOn } from '../model.ts';
import { createCalendarRepository } from '../repository.ts';

export const createScheduleEffect: ScheduleEffect = (deps) => ({
  async of(sectionId, { from, before, after }) {
    const repo = createCalendarRepository(deps.db);
    const rows = await repo.sessionsFrom(sectionId, from);
    const last = rows.at(-1)?.heldOn;
    if (last === undefined) return { overlapsExtra: false, voided: [], statements: [] };
    const closures = await repo.closuresIn(from, last);
    let overlapsExtra = false;
    /**
     * Rows that mean nothing under the new schedule. Kept, they would come back with a later one. The
     * statement spares those with attendance.
     */
    const gone = new Set<SessionRow>();
    for (const row of rows) {
      const slots = slotsOn(row.heldOn, after);
      if (row.kind === 'scheduled') {
        const kept = slots.some(({ startsMinute }) => startsMinute === row.startsMinute);
        if (!kept) gone.add(row);
      } else if (slots.some((slot) => overlaps(slot, row))) {
        if (row.status === 'cancelled') gone.add(row);
        else overlapsExtra = true;
      }
    }
    const kept = rows.filter((row) => !gone.has(row));
    const voided: VoidedSession[] = [];
    for (const { heldOn, startsMinute, kind, status } of gone) {
      if (kind !== 'scheduled' || status !== 'cancelled') continue;
      // Under a closure there was no session to lose.
      const had = sessionsOn(heldOn, { slots: before, closures, rows }).some(
        (session) => session.startsMinute === startsMinute,
      );
      if (!had) continue;
      const instead = sessionsOn(heldOn, { slots: after, closures, rows: kept })
        .filter((session) => session.status === 'open')
        .map((session) => session.startsMinute);
      voided.push({ heldOn, startsMinute, instead });
    }
    return {
      overlapsExtra,
      voided,
      statements: gone.size === 0 ? [] : [repo.forget([...gone].map(({ id }) => id))],
    };
  },

  ended: (sectionId, from) => [createCalendarRepository(deps.db).forgetFrom(sectionId, from)],
});
