// The parents' contract (T3.3): their own children, each with the newest class, the next one and the assignment, and a
// child's record page by page. It names no teacher and no other child, and counts nobody.
import { isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);

/** At most this many sessions per page. */
export const RECORD_PAGE_SIZE = 30;

/** Where a page ended: the day and the start of its last session. A child is in one section at a time. */
const CURSOR = /^(\d{4}-\d{2}-\d{2})-(\d{1,4})$/;
interface Place {
  readonly heldOn: string;
  readonly startsMinute: number;
}
export const cursorOf = ({ heldOn, startsMinute }: Place): string => `${heldOn}-${startsMinute}`;
export function parseCursor(value: string | undefined): Place | null {
  const [, heldOn, startsMinute] = CURSOR.exec(value ?? '') ?? [];
  return heldOn === undefined || startsMinute === undefined
    ? null
    : { heldOn, startsMinute: Number(startsMinute) };
}

export const ChildParamsSchema = z.object({ studentId: IdSchema });
export const RecordQuerySchema = z.object({
  before: z
    .string()
    .regex(CURSOR)
    .refine((value) => isCalendarDate(value.slice(0, 10)))
    .optional(),
});

/** 1 is the best of four. */
const GradeSchema = z.number().int().min(1).max(4).nullable();

const RecordEntrySchema = z
  .object({
    sessionId: z.string(),
    sectionName: z.string(),
    heldOn: z.string(),
    startsMinute: z.number().int(),
    status: z.enum(['present', 'absent', 'late', 'excused']),
    evaluation: z
      .object({
        memorization: GradeSchema,
        tajweed: GradeSchema,
        behavior: GradeSchema,
        note: z.string().nullable(),
        /** There is a note, and its text cannot be read now. */
        noteUnavailable: z.boolean(),
      })
      .nullable(),
  })
  .openapi('RecordEntry');
export type RecordEntry = z.infer<typeof RecordEntrySchema>;

export const ChildRecordSchema = z
  .object({
    /** The newest first. */
    sessions: z.array(RecordEntrySchema).max(RECORD_PAGE_SIZE),
    /** `before` for the next page; null on the last one. */
    next: z.string().nullable(),
  })
  .openapi('ChildRecord');
export type ChildRecord = z.infer<typeof ChildRecordSchema>;

const ChildSchema = z
  .object({
    studentId: z.string(),
    fullName: z.string(),
    /** The words about a child agree with it in Arabic. */
    gender: z.enum(['male', 'female']),
    /** The section the child is in today, or the one they start in next. */
    section: z.object({ name: z.string(), groupLink: z.string().nullable() }).nullable(),
    /** A union: `.nullable()` would make the shared component itself nullable in the contract. */
    last: z.union([RecordEntrySchema, z.null()]),
    next: z
      .object({
        sectionName: z.string(),
        heldOn: z.string(),
        startsMinute: z.number().int(),
        endsMinute: z.number().int(),
      })
      .nullable(),
    assignment: z
      .object({
        /** Null when it cannot be read now. */
        text: z.string().nullable(),
        givenAt: z.number().int(),
      })
      .nullable(),
  })
  .openapi('Child');
export type Child = z.infer<typeof ChildSchema>;

export const ChildrenSchema = z
  .object({
    /** In the order they were linked. */
    children: z.array(ChildSchema),
    center: z.object({ contactPhone: z.string().nullable(), groupLink: z.string().nullable() }),
  })
  .openapi('Children');
export type Children = z.infer<typeof ChildrenSchema>;
