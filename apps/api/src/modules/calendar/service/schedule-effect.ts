// What a new schedule does to the sessions already known (T2.1): the sections module asks through its port,
// because the calendar is above it.
import type { ScheduleEffect, VoidedSession } from '../../sections/index.ts';
import { overlaps, sessionsOn, weekdayOf } from '../model.ts';
import { createCalendarRepository } from '../repository.ts';

export const createScheduleEffect: ScheduleEffect = (deps) => ({
  async of(sectionId, { from, before, after }) {
    const repo = createCalendarRepository(deps.db);
    const rows = await repo.sessionsFrom(sectionId, from);
    const last = rows.at(-1)?.heldOn;
    if (last === undefined) return { overlapsExtra: false, voided: [] };
    const closures = await repo.closuresIn(from, last);
    const overlapsExtra = rows.some(
      (row) =>
        row.kind === 'extra' &&
        row.status !== 'cancelled' &&
        after.some((slot) => slot.weekday === weekdayOf(row.heldOn) && overlaps(slot, row)),
    );
    const voided: VoidedSession[] = [];
    for (const { heldOn, startsMinute, kind, status } of rows) {
      if (kind !== 'scheduled' || status !== 'cancelled') continue;
      const has = (session: { readonly startsMinute: number }) =>
        session.startsMinute === startsMinute;
      const now = sessionsOn(heldOn, { slots: after, closures, rows });
      if (!sessionsOn(heldOn, { slots: before, closures, rows }).some(has) || now.some(has))
        continue;
      const instead = now.filter((session) => session.status === 'open');
      voided.push({
        heldOn,
        startsMinute,
        instead: instead.map((session) => session.startsMinute),
      });
    }
    return { overlapsExtra, voided };
  },
});
