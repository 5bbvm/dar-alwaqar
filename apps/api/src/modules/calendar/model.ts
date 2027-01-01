// The calendar's contract and rules (T2.1, D-132): the days without classes, and which class sessions a
// section has. A session follows from the weekly schedule and the closures; a stored row only says what
// happened to it, or adds one. Everything that needs sessions asks `sessionsOf`.
import { addDays, centerTime, isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);
/** A day at the center, `YYYY-MM-DD`. */
const DaySchema = z.string().refine(isCalendarDate);
export const CLOSURE_LABEL_MAX_LENGTH = 60;
/** How far back a closure or an extra session may be entered late, as an enrolment. */
export const MAX_DAYS_BACK = 30;
/** How far ahead the calendar can be planned, as a schedule. */
export const MAX_DAYS_AHEAD = 366;
/** The longest closure: a mistyped year is refused, a summer break is not. */
export const MAX_CLOSURE_DAYS = 120;

export const ClosureParamsSchema = z.object({ closureId: IdSchema });

export const CreateClosureRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of creating a second closure. */
    closureId: IdSchema,
    startsOn: DaySchema,
    /** The last day without classes. */
    endsOn: DaySchema,
    /** Checked by the rule for names in the service. */
    label: z.string().min(1).max(CLOSURE_LABEL_MAX_LENGTH),
  })
  .openapi('CreateClosureRequest');
export type CreateClosureRequest = z.infer<typeof CreateClosureRequestSchema>;

export const ClosureResultSchema = z
  .object({
    /** False when nothing was written, because attendance was submitted on `submittedOn`. */
    saved: z.boolean(),
    submittedOn: z.string().nullable(),
  })
  .openapi('ClosureResult');
export type ClosureResult = z.infer<typeof ClosureResultSchema>;

export const ClosureSchema = z.object({
  closureId: z.string(),
  startsOn: z.string(),
  endsOn: z.string(),
  label: z.string(),
});
export type Closure = z.infer<typeof ClosureSchema>;
export const ClosuresSchema = z
  .object({
    /** The latest first. */
    closures: z.array(ClosureSchema),
  })
  .openapi('Closures');

const sessionKey = {
  sectionId: IdSchema,
  heldOn: DaySchema,
  /** Minutes from midnight at the center. */
  startsMinute: z.number().int().min(0).max(1439),
};
/** One session of a section: a section never has two that start together. */
export const SessionKeySchema = z.strictObject(sessionKey).openapi('ClassSessionKey');
export type SessionKey = z.infer<typeof SessionKeySchema>;

export const AddSessionRequestSchema = z
  .strictObject({
    /** Random, made by the browser, as a closure's. */
    sessionId: IdSchema,
    ...sessionKey,
    endsMinute: z.number().int().min(1).max(1440),
  })
  .refine(({ startsMinute, endsMinute }) => endsMinute > startsMinute, { path: ['endsMinute'] })
  .openapi('AddClassSessionRequest');
export type AddSessionRequest = z.infer<typeof AddSessionRequestSchema>;

export const SectionParamsSchema = z.object({ sectionId: IdSchema });

const PlannedSessionSchema = z.object({
  heldOn: z.string(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
  extra: z.boolean(),
  cancelled: z.boolean(),
});
export type PlannedSession = z.infer<typeof PlannedSessionSchema>;
export const PlannedSessionsSchema = z
  .object({
    /** The next one first. */
    sessions: z.array(PlannedSessionSchema),
  })
  .openapi('PlannedClassSessions');

/** A weekly slot over a range of days, as the sections module stores it: `validTo` is the first day after. */
export interface DatedSlot {
  readonly weekday: number;
  readonly startsMinute: number;
  readonly endsMinute: number;
  readonly validFrom: string;
  readonly validTo: string | null;
}

export type SessionStatus = 'open' | 'submitted' | 'cancelled';

/** What is stored about one session of a section. */
export interface SessionRow {
  readonly id: string;
  readonly heldOn: string;
  readonly startsMinute: number;
  readonly endsMinute: number;
  readonly kind: 'scheduled' | 'extra';
  readonly status: SessionStatus;
}

export type DayRange = Pick<Closure, 'startsOn' | 'endsOn'>;

export interface ClassSession {
  readonly heldOn: string;
  readonly startsMinute: number;
  readonly endsMinute: number;
  readonly status: SessionStatus;
  /** Its row, if anything was stored about it. */
  readonly rowId: string | null;
}

export interface SectionCalendar {
  readonly slots: readonly DatedSlot[];
  readonly closures: readonly DayRange[];
  readonly rows: readonly SessionRow[];
}

/** How long after a session its teacher may still submit, correct or cancel it (D-119). */
const WINDOW_MS = 48 * 3_600_000;
/** How many days back a session can have been held and still be in its window: the longest ends at midnight. */
export const WINDOW_DAYS_BACK = 2;

export interface SessionWindow {
  readonly opensAt: number;
  /** The first moment that is too late. */
  readonly closesAt: number;
}

/** When a teacher may act on a session: from its start until 48 hours after its end. */
export const windowOf = ({
  heldOn,
  startsMinute,
  endsMinute,
}: Pick<ClassSession, 'heldOn' | 'startsMinute' | 'endsMinute'>): SessionWindow => ({
  opensAt: centerTime(heldOn, startsMinute),
  closesAt: centerTime(heldOn, endsMinute) + WINDOW_MS,
});

export const isOpenAt = ({ opensAt, closesAt }: SessionWindow, now: number): boolean =>
  opensAt <= now && now < closesAt;

/** 0 is Sunday, as in the schedule. */
export const weekdayOf = (day: string): number => new Date(`${day}T00:00:00Z`).getUTCDay();

type Hours = Pick<ClassSession, 'startsMinute' | 'endsMinute'>;
export const overlaps = (a: Hours, b: Hours): boolean =>
  a.startsMinute < b.endsMinute && b.startsMinute < a.endsMinute;

/** The slots in force on a day. */
export const slotsOn = (day: string, slots: readonly DatedSlot[]): DatedSlot[] => {
  const weekday = weekdayOf(day);
  return slots.filter(
    (slot) =>
      slot.weekday === weekday &&
      slot.validFrom <= day &&
      (slot.validTo === null || day < slot.validTo),
  );
};

const covers = (day: string) => (closure: DayRange) =>
  closure.startsOn <= day && day <= closure.endsOn;

/**
 * The sessions of one section on one day, by their start. A submitted one always counts, with the hours it
 * was held at. The others exist while the center is open and a slot, or an extra row, gives them; a row for a
 * slot that is gone means nothing (a new schedule removes it).
 */
export function sessionsOn(
  day: string,
  { slots, closures, rows }: SectionCalendar,
): ClassSession[] {
  const stored = new Map(
    rows.filter(({ heldOn }) => heldOn === day).map((row) => [row.startsMinute, row]),
  );
  const sessions = new Map<number, ClassSession>();
  const put = ({ startsMinute, endsMinute }: Hours): void => {
    const row = stored.get(startsMinute);
    const [status, rowId] = [row?.status ?? 'open', row?.id ?? null];
    sessions.set(startsMinute, { heldOn: day, startsMinute, endsMinute, status, rowId });
  };
  if (!closures.some(covers(day))) {
    for (const row of stored.values()) if (row.kind === 'extra') put(row);
    for (const slot of slotsOn(day, slots)) put(slot);
  }
  for (const row of stored.values()) if (row.status === 'submitted') put(row);
  return [...sessions.values()].sort((a, b) => a.startsMinute - b.startsMinute);
}

/** Every day from one to another, both included. */
export function daysBetween(from: string, to: string): string[] {
  const days: string[] = [];
  for (let day = from; day <= to; day = addDays(day, 1)) days.push(day);
  return days;
}

/**
 * The sessions of one section over these days. Many sections share one list of days: over two years, making it
 * anew for each would be most of the work.
 */
export function sessionsOver(days: readonly string[], calendar: SectionCalendar): ClassSession[] {
  // By day first, so no day looks through every row.
  const rows = Map.groupBy(calendar.rows, ({ heldOn }) => heldOn);
  return days.flatMap((day) => sessionsOn(day, { ...calendar, rows: rows.get(day) ?? [] }));
}

/** The sessions of one section from a day to another, both included. */
export const sessionsOf = (from: string, to: string, calendar: SectionCalendar): ClassSession[] =>
  sessionsOver(daysBetween(from, to), calendar);
