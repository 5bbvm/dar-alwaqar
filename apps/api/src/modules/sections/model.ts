// The sections' contract and rules (T1.2).
import { addDays, isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);
export const SECTION_NAME_MAX_LENGTH = 80;
const MAX_SLOTS = 14;
/** How far ahead a schedule can be planned. */
export const MAX_DAYS_AHEAD = 366;
const VersionSchema = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);

export const SectionParamsSchema = z.object({ sectionId: IdSchema });
export const SectionTeacherParamsSchema = z.object({ sectionId: IdSchema, teacherId: IdSchema });

const fields = {
  /** Checked by the rule for names in the service, as the link is by the settings' rule. */
  name: z.string().min(1).max(SECTION_NAME_MAX_LENGTH),
  gender: z.enum(['male', 'female']),
  groupLink: z.string().max(200).nullable(),
};

export const CreateSectionRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of creating a second section. */
    sectionId: IdSchema,
    ...fields,
  })
  .openapi('CreateSectionRequest');
export type CreateSectionRequest = z.infer<typeof CreateSectionRequestSchema>;

export const UpdateSectionRequestSchema = z
  .strictObject({ ...fields, version: VersionSchema })
  .openapi('UpdateSectionRequest');
export type UpdateSectionRequest = z.infer<typeof UpdateSectionRequestSchema>;

export const ArchiveSectionRequestSchema = z
  .strictObject({ version: VersionSchema })
  .openapi('ArchiveSectionRequest');

const slot = {
  /** 0 is Sunday. */
  weekday: z.number().int().min(0).max(6),
  /** Minutes from midnight at the center. */
  startsMinute: z.number().int().min(0).max(1439),
  endsMinute: z.number().int().min(1).max(1440),
};
/** One weekly meeting. */
export const SlotSchema = z.object(slot);
export type Slot = z.infer<typeof SlotSchema>;

export const ScheduleRequestSchema = z
  .strictObject({
    version: VersionSchema,
    /** The first day of these times, `YYYY-MM-DD` at the center. */
    from: z.string().refine(isCalendarDate),
    slots: z
      .array(
        z.strictObject(slot).refine(({ startsMinute, endsMinute }) => endsMinute > startsMinute),
      )
      .min(1)
      .max(MAX_SLOTS),
    /** Save although a teacher of the section teaches another one at that time (Q9). */
    acceptClashes: z.boolean(),
    /** Save although a cancelled session loses its place (T2.1). Not sent by an app from before it. */
    acceptVoided: z.boolean().optional(),
  })
  .openapi('SectionScheduleRequest');
export type ScheduleRequest = z.infer<typeof ScheduleRequestSchema>;

export const AssignTeacherRequestSchema = z
  .strictObject({ acceptClashes: z.boolean() })
  .openapi('AssignTeacherRequest');

const ClashSchema = z.object({
  teacherId: z.string(),
  teacherName: z.string(),
  /** The other section, and when it meets. */
  sectionName: z.string(),
  ...slot,
});
export type Clash = z.infer<typeof ClashSchema>;

export const ClashResultSchema = z
  .object({
    /** False when nothing was written, because of `clashes`: the admin decides, then sends it again. */
    saved: z.boolean(),
    clashes: z.array(ClashSchema),
  })
  .openapi('SectionClashResult');
export type ClashResult = z.infer<typeof ClashResultSchema>;

const VoidedSessionSchema = z.object({
  heldOn: z.string(),
  startsMinute: z.number().int(),
  /** The starts of the sessions that the new times give that day, not cancelled. */
  instead: z.array(z.number().int()),
});
/** A cancelled session whose time the new schedule does not have. */
export type VoidedSession = z.infer<typeof VoidedSessionSchema>;

export const ScheduleResultSchema = z
  .object({
    /** False when nothing was written, because of `clashes` or `voided`: the admin decides. */
    saved: z.boolean(),
    clashes: z.array(ClashSchema),
    voided: z.array(VoidedSessionSchema),
  })
  .openapi('SectionScheduleResult');
export type ScheduleResult = z.infer<typeof ScheduleResultSchema>;

/** A slot over a range of days: from `validFrom`, up to but not including `validTo`. */
export interface DatedSlot extends Slot {
  readonly validFrom: string;
  readonly validTo: string | null;
}

const sameHours = (a: Slot, b: Slot): boolean =>
  a.weekday === b.weekday && a.startsMinute < b.endsMinute && b.startsMinute < a.endsMinute;

/** Whether two of the slots meet at one time. */
export const overlapping = (slots: readonly Slot[]): boolean =>
  slots.some((one, index) => slots.slice(index + 1).some((other) => sameHours(one, other)));

/** Whether both slots meet at one time on some day. */
export const clashing = (a: DatedSlot, b: DatedSlot): boolean =>
  sameHours(a, b) &&
  (a.validTo === null || b.validFrom < a.validTo) &&
  (b.validTo === null || a.validFrom < b.validTo);

export interface Timetable {
  /** The slots in force today; of an archived section, its last ones. */
  readonly current: readonly Slot[];
  /** The slots that replace them, if an edit has not started yet. */
  readonly upcoming: { readonly from: string; readonly slots: readonly Slot[] } | null;
  /** The first day the next edit may start: tomorrow, or today while no slot was ever in force. */
  readonly earliestStart: string;
}

const inOrder = (slots: readonly DatedSlot[]): Slot[] =>
  slots
    .map(({ weekday, startsMinute, endsMinute }) => ({ weekday, startsMinute, endsMinute }))
    .sort((a, b) => a.weekday - b.weekday || a.startsMinute - b.startsMinute);

/** What a section's rows mean on this day. */
/** Every slot once `slots` hold from this day: what waits is dropped and what is in force ends then. */
export function rescheduled(
  rows: readonly DatedSlot[],
  today: string,
  from: string,
  slots: readonly DatedSlot[],
): DatedSlot[] {
  const started = rows.filter(({ validFrom }) => validFrom <= today);
  return [
    ...started.map((row) =>
      row.validTo === null || row.validTo > today ? { ...row, validTo: from } : row,
    ),
    ...slots,
  ];
}

export function timetable(rows: readonly DatedSlot[], today: string, archived = false): Timetable {
  const started = rows.filter((row) => row.validFrom <= today);
  const inForce = started.filter((row) => row.validTo === null || row.validTo > today);
  const lastDay = started.reduce((last, { validTo }) => {
    return validTo !== null && validTo > last ? validTo : last;
  }, '');
  const ahead = rows.filter((row) => row.validFrom > today);
  const from = ahead[0]?.validFrom;
  return {
    current: inOrder(archived ? started.filter(({ validTo }) => validTo === lastDay) : inForce),
    upcoming: from === undefined ? null : { from, slots: inOrder(ahead) },
    earliestStart: started.length === 0 ? today : addDays(today, 1),
  };
}
