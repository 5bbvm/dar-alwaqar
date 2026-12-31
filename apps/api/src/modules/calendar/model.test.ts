// Which sessions a section has (T2.1): each rule by hand, and random calendars against a naive model that
// asks one question per day and minute.
import { addDays } from '@dar-alwaqar/shared';
import { describe, expect, it } from 'vitest';
import {
  AddSessionRequestSchema,
  type DatedSlot,
  type SectionCalendar,
  type SessionRow,
  sessionsOf,
  sessionsOn,
  weekdayOf,
} from './model.ts';

const SUNDAY = '2027-01-03';
const slot = (weekday: number, startsMinute: number, more: Partial<DatedSlot> = {}): DatedSlot => ({
  weekday,
  startsMinute,
  endsMinute: startsMinute + 60,
  validFrom: '2026-01-01',
  validTo: null,
  ...more,
});
const row = (heldOn: string, startsMinute: number, more: Partial<SessionRow> = {}): SessionRow => ({
  id: `${heldOn} ${startsMinute}`,
  heldOn,
  startsMinute,
  endsMinute: startsMinute + 60,
  kind: 'scheduled',
  status: 'cancelled',
  ...more,
});
const calendar = (parts: Partial<SectionCalendar>): SectionCalendar => ({
  slots: [slot(0, 960)],
  closures: [],
  rows: [],
  ...parts,
});
const brief = (day: string, parts: Partial<SectionCalendar> = {}) =>
  sessionsOn(day, calendar(parts)).map(
    ({ startsMinute, endsMinute, status }) => `${startsMinute}-${endsMinute} ${status}`,
  );

describe('the sessions of a day', () => {
  it('counts the days of the week from Sunday', () => {
    expect([0, 1, 6].map((days) => weekdayOf(addDays(SUNDAY, days)))).toEqual([0, 1, 6]);
  });

  it('follow the schedule in force: its first day counts, its end does not', () => {
    const slots = [
      slot(0, 960, { validFrom: SUNDAY, validTo: '2027-01-17' }),
      slot(0, 1020, { validFrom: '2027-01-17' }),
    ];
    expect(brief('2026-12-27', { slots })).toEqual([]);
    expect(brief(SUNDAY, { slots })).toEqual(['960-1020 open']);
    expect(brief('2027-01-10', { slots })).toEqual(['960-1020 open']);
    expect(brief('2027-01-17', { slots })).toEqual(['1020-1080 open']);
    expect(brief('2027-01-04', { slots })).toEqual([]);
  });

  it('are none on both days of a closure, extra ones included, and are back around it', () => {
    const closures = [{ startsOn: SUNDAY, endsOn: '2027-01-10' }];
    const rows = [row(SUNDAY, 600, { kind: 'extra', status: 'open' })];
    expect(brief(SUNDAY, { closures, rows })).toEqual([]);
    expect(brief('2027-01-10', { closures })).toEqual([]);
    expect(brief('2026-12-27', { closures })).toHaveLength(1);
    expect(brief('2027-01-17', { closures })).toHaveLength(1);
  });

  it('include a cancelled one and an extra one, by their start', () => {
    const rows = [row(SUNDAY, 960), row(SUNDAY, 600, { kind: 'extra', status: 'open' })];
    expect(brief(SUNDAY, { rows })).toEqual(['600-660 open', '960-1020 cancelled']);
  });

  it('ignore a row whose slot is gone, until that time is back', () => {
    const rows = [row(SUNDAY, 960)];
    expect(brief(SUNDAY, { rows, slots: [slot(0, 1020)] })).toEqual(['1020-1080 open']);
    expect(brief(SUNDAY, { rows })).toEqual(['960-1020 cancelled']);
  });

  it('keep a submitted one with its hours, whatever the schedule or a closure says', () => {
    const rows = [row(SUNDAY, 960, { status: 'submitted', endsMinute: 1050 })];
    for (const parts of [{}, { slots: [] }, { closures: [{ startsOn: SUNDAY, endsOn: SUNDAY }] }]) {
      expect(brief(SUNDAY, { rows, ...parts })).toEqual(['960-1050 submitted']);
    }
  });
});

/** A small repeatable generator: the seed is in the failure's name. */
function random(seed: number) {
  let state = seed;
  const next = (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
  return { next, pick: <T>(values: readonly T[]): T => values[next(values.length)] as T };
}

/** Schedules that replace each other, as edits do, with closures and rows thrown over them. */
function randomCalendar(seed: number): SectionCalendar {
  const { next, pick } = random(seed);
  const slots: DatedSlot[] = [];
  let validFrom = addDays(SUNDAY, next(10));
  const edits = 1 + next(4);
  for (let edit = 1; edit <= edits; edit += 1) {
    const validTo = edit === edits && next(3) > 0 ? null : addDays(validFrom, 1 + next(20));
    for (let weekday = 0; weekday < 7; weekday += 1) {
      for (const start of [600, 720, 960]) {
        if (next(5) === 0) slots.push(slot(weekday, start, { validFrom, validTo }));
      }
    }
    if (validTo === null) break;
    validFrom = validTo;
  }
  const closures = Array.from({ length: next(3) }, () => {
    const startsOn = addDays(SUNDAY, next(60));
    return { startsOn, endsOn: addDays(startsOn, next(8)) };
  });
  const rows = new Map<string, SessionRow>();
  for (let count = next(25); count > 0; count -= 1) {
    const one = row(addDays(SUNDAY, next(60)), pick([600, 720, 840, 960]), {
      kind: pick(['scheduled', 'extra']),
      status: pick(['open', 'cancelled', 'submitted']),
      endsMinute: 1000 + next(50),
    });
    rows.set(one.id, one);
  }
  return { slots, closures, rows: [...rows.values()] };
}

/** One question for each day and each minute anything could start at. */
function naive(from: string, days: number, { slots, closures, rows }: SectionCalendar): string[] {
  const found: string[] = [];
  for (let offset = 0; offset < days; offset += 1) {
    const day = addDays(from, offset);
    const closed = closures.some(({ startsOn, endsOn }) => day >= startsOn && day <= endsOn);
    for (const start of [600, 720, 840, 960]) {
      const stored = rows.find((one) => one.heldOn === day && one.startsMinute === start);
      const planned = slots.find(
        (one) =>
          one.startsMinute === start &&
          one.weekday === new Date(day).getUTCDay() &&
          one.validFrom <= day &&
          !(one.validTo !== null && one.validTo <= day),
      );
      let hours: { readonly endsMinute: number } | undefined;
      if (stored?.status === 'submitted') hours = stored;
      else if (!closed) hours = planned ?? (stored?.kind === 'extra' ? stored : undefined);
      if (hours !== undefined) {
        found.push(`${day} ${start}-${hours.endsMinute} ${stored?.status ?? 'open'}`);
      }
    }
  }
  return found;
}

describe('the sessions of a range', () => {
  it('are what the naive model finds, across schedule changes, closures and rows', () => {
    let sessions = 0;
    for (let seed = 1; seed <= 300; seed += 1) {
      const one = randomCalendar(seed);
      const derived = sessionsOf(SUNDAY, addDays(SUNDAY, 69), one).map(
        ({ heldOn, startsMinute, endsMinute, status }) =>
          `${heldOn} ${startsMinute}-${endsMinute} ${status}`,
      );
      expect(derived, `seed ${seed}`).toEqual(naive(SUNDAY, 70, one));
      sessions += derived.length;
    }
    // Not vacuous.
    expect(sessions).toBeGreaterThan(5_000);
  });

  it('include both ends, and none when the range is empty', () => {
    const days = sessionsOf(SUNDAY, '2027-01-10', calendar({})).map(({ heldOn }) => heldOn);
    expect(days).toEqual([SUNDAY, '2027-01-10']);
    expect(sessionsOf('2027-01-10', SUNDAY, calendar({}))).toEqual([]);
  });
});

describe('an extra session', () => {
  it('ends after it starts', () => {
    const request = {
      sessionId: 'a'.repeat(32),
      sectionId: 'b'.repeat(32),
      heldOn: SUNDAY,
      startsMinute: 600,
    };
    expect(AddSessionRequestSchema.safeParse({ ...request, endsMinute: 601 }).success).toBe(true);
    expect(AddSessionRequestSchema.safeParse({ ...request, endsMinute: 600 }).success).toBe(false);
  });
});
