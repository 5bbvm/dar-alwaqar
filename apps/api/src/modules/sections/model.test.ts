// What a schedule means on a day, and when two of them clash (T1.2). Pure rules, no database.
import { describe, expect, it } from 'vitest';
import {
  clashing,
  type DatedSlot,
  overlapping,
  ScheduleRequestSchema,
  type Slot,
  timetable,
} from './model.ts';

const slot = (weekday: number, startsMinute: number, endsMinute: number): Slot => ({
  weekday,
  startsMinute,
  endsMinute,
});
const dated = (
  validFrom: string,
  validTo: string | null,
  base = slot(0, 960, 1050),
): DatedSlot => ({
  ...base,
  validFrom,
  validTo,
});

describe('the slots of one schedule', () => {
  it('overlap only on one day, and not when one ends as the other begins', () => {
    expect(overlapping([slot(0, 960, 1050), slot(1, 960, 1050)])).toBe(false);
    expect(overlapping([slot(0, 960, 1050), slot(0, 1050, 1100)])).toBe(false);
    expect(overlapping([slot(0, 960, 1050), slot(0, 1049, 1100)])).toBe(true);
    expect(overlapping([slot(0, 960, 1050), slot(1, 0, 60), slot(0, 900, 1200)])).toBe(true);
  });

  it('are refused when they end before they start, or on no weekday, or on no real day', () => {
    const request = (slots: readonly Slot[], from = '2027-01-05') =>
      ScheduleRequestSchema.safeParse({ version: 1, from, slots, acceptClashes: false }).success;
    expect(request([slot(6, 0, 1440)])).toBe(true);
    expect(request([])).toBe(false);
    expect(request([slot(0, 960, 960)])).toBe(false);
    expect(request([slot(0, 960, 900)])).toBe(false);
    expect(request([slot(7, 960, 1000)])).toBe(false);
    expect(request([slot(0, 960, 1441)])).toBe(false);
    expect(request([slot(0, 960, 1000)], '2027-02-30')).toBe(false);
  });
});

describe('two sections of one teacher', () => {
  it('clash only while both schedules are in force', () => {
    const open = dated('2027-01-01', null);
    expect(clashing(open, dated('2027-06-01', null))).toBe(true);
    expect(clashing(open, dated('2026-01-01', '2027-01-01'))).toBe(false);
    expect(clashing(open, dated('2026-01-01', '2027-01-02'))).toBe(true);
    expect(clashing(dated('2026-01-01', '2027-01-01'), open)).toBe(false);
    expect(clashing(open, dated('2027-01-01', null, slot(0, 1050, 1100)))).toBe(false);
  });
});

describe('a section on a day', () => {
  const TODAY = '2027-01-10';

  it('may start its first schedule today, and later ones tomorrow', () => {
    expect(timetable([], TODAY)).toEqual({ current: [], upcoming: null, earliestStart: TODAY });
    expect(timetable([dated('2027-01-20', null)], TODAY).earliestStart).toBe(TODAY);
    expect(timetable([dated(TODAY, null)], TODAY).earliestStart).toBe('2027-01-11');
    expect(timetable([dated('2026-01-01', '2026-02-01')], TODAY).earliestStart).toBe('2027-01-11');
  });

  it('shows what is in force and what replaces it, each in the order of the week', () => {
    const rows = [
      dated('2026-01-01', '2026-06-01', slot(5, 0, 60)),
      dated('2026-06-01', '2027-01-11', slot(3, 960, 1050)),
      dated('2026-06-01', '2027-01-11', slot(1, 960, 1050)),
      dated('2027-01-11', null, slot(2, 1000, 1050)),
      dated('2027-01-11', null, slot(2, 900, 950)),
    ];
    expect(timetable(rows, TODAY)).toMatchObject({
      current: [slot(1, 960, 1050), slot(3, 960, 1050)],
      upcoming: { from: '2027-01-11', slots: [slot(2, 900, 950), slot(2, 1000, 1050)] },
    });
    expect(timetable(rows, '2027-01-11')).toMatchObject({
      current: [slot(2, 900, 950), slot(2, 1000, 1050)],
      upcoming: null,
    });
  });

  it('keeps showing the last schedule once it is archived', () => {
    const rows = [
      dated('2026-01-01', '2026-06-01', slot(5, 0, 60)),
      dated('2026-06-01', '2026-12-01', slot(3, 960, 1050)),
    ];
    expect(timetable(rows, TODAY).current).toEqual([]);
    expect(timetable(rows, TODAY, true).current).toEqual([slot(3, 960, 1050)]);
    expect(timetable([], TODAY, true).current).toEqual([]);
  });
});
