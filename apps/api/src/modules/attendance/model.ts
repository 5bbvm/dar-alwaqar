// Attendance's contract (T2.2, D-134). The teacher sends only the exceptions: everyone else on the list was
// present. `rosterHash` names the list the teacher saw, so nobody is marked present unseen.
import { isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);

export const EXCEPTIONS = ['absent', 'late', 'excused'] as const;
export const STATUSES = ['present', ...EXCEPTIONS] as const;
export type AttendanceStatus = (typeof STATUSES)[number];

/** A section never has two sessions that start together, so these name one. */
export const SessionParamsSchema = z.object({
  sectionId: IdSchema,
  heldOn: z.string().refine(isCalendarDate),
  /** Minutes from midnight at the center. */
  startsMinute: z.coerce.number().int().min(0).max(1439),
});

/** More students than any section has: only a limit on the request. */
const MAX_EXCEPTIONS = 200;
const ExceptionSchema = z.strictObject({ studentId: IdSchema, status: z.enum(EXCEPTIONS) });
export type Exception = z.infer<typeof ExceptionSchema>;

export const SubmitAttendanceRequestSchema = z
  .strictObject({
    /** As read with the list. */
    rosterHash: z.string().regex(/^[0-9a-f]{64}$/),
    exceptions: z
      .array(ExceptionSchema)
      .max(MAX_EXCEPTIONS)
      .refine((all) => new Set(all.map(({ studentId }) => studentId)).size === all.length),
  })
  .openapi('SubmitAttendanceRequest');
export type SubmitAttendanceRequest = z.infer<typeof SubmitAttendanceRequestSchema>;

export const StudentInSessionParamsSchema = SessionParamsSchema.extend({ studentId: IdSchema });

export const CorrectAttendanceRequestSchema = z
  .strictObject({
    status: z.enum(STATUSES),
    /** As read with the list; null for a student who has no status yet. */
    version: z.number().int().min(1).nullable(),
    /**
     * The version of the evaluation the user agreed to lose, as read with the list: only someone who attended
     * keeps one (T2.4).
     */
    removesEvaluation: z.number().int().min(1).optional(),
  })
  .openapi('CorrectAttendanceRequest');
export type CorrectAttendanceRequest = z.infer<typeof CorrectAttendanceRequestSchema>;

/** When the answer was made, so a device with a wrong clock still knows what is open. */
const now = z.number().int();

const session = {
  sectionId: z.string(),
  sectionName: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
  state: z.enum(['open', 'submitted', 'cancelled']),
  /** The teacher may act from this moment on. */
  opensAt: z.number().int(),
  /** The first moment that is too late. */
  closesAt: z.number().int(),
};

const ListedSessionSchema = z.object({
  ...session,
  /** How many students the section has on that day. */
  students: z.number().int(),
});
export type ListedSession = z.infer<typeof ListedSessionSchema>;

export const TeacherSessionsSchema = z
  .object({
    now,
    /** Today at the center. */
    day: z.string(),
    /** The name of the closure today is in, if there is one. */
    closure: z.string().nullable(),
    today: z.array(ListedSessionSchema),
    /** Earlier sessions whose attendance is missing and can still be sent, the oldest first. */
    pending: z.array(ListedSessionSchema),
    /** Earlier sessions whose attendance was sent and can still be corrected, the oldest first. */
    sent: z.array(ListedSessionSchema),
  })
  .openapi('TeacherSessions');
export type TeacherSessions = z.infer<typeof TeacherSessionsSchema>;

export const SessionAttendanceSchema = z
  .object({
    ...session,
    now,
    submittedAt: z.number().int().nullable(),
    /** By name. Empty while nobody can be marked: before the start, cancelled, or too late and never sent. */
    students: z.array(
      z.object({
        studentId: z.string(),
        fullName: z.string(),
        /** Null until the attendance is submitted; for an admin, also when the student was enrolled late. */
        status: z.enum(STATUSES).nullable(),
        /** What a correction is made from; null without a status. */
        version: z.number().int().nullable(),
        /** The version of the student's evaluation for this session (T2.4); null without one. */
        evaluationVersion: z.number().int().nullable(),
      }),
    ),
    /** What to send with the attendance; null when none can be sent. */
    rosterHash: z.string().nullable(),
  })
  .openapi('SessionAttendance');
export type SessionAttendance = z.infer<typeof SessionAttendanceSchema>;

/** A session that waits for someone: nothing was submitted, or some of its students have no status. */
const MissingSessionSchema = z.object({
  sectionId: z.string(),
  sectionName: z.string(),
  heldOn: z.string(),
  startsMinute: z.number().int(),
  endsMinute: z.number().int(),
  /** 0 when nothing was submitted at all. */
  withoutStatus: z.number().int(),
});
export type MissingSession = z.infer<typeof MissingSessionSchema>;

export const MissingAttendanceQuerySchema = z.object({
  /** `older`: those before the last 14 days. */
  range: z.enum(['recent', 'older']).default('recent'),
});

export const MissingAttendanceSchema = z
  .object({
    /** The latest first, and no more than 100 of the older ones. */
    sessions: z.array(MissingSessionSchema),
    /** How many there are before the last 14 days. */
    older: z.number().int(),
  })
  .openapi('MissingAttendance');
export type MissingAttendance = z.infer<typeof MissingAttendanceSchema>;

export const SectionParamsSchema = z.object({ sectionId: IdSchema });
export const PastSessionsQuerySchema = z.object({
  /** Only sessions before this day: the previous answer's `older`. */
  before: z.string().refine(isCalendarDate).optional(),
});

export const PastSessionsSchema = z
  .object({
    sectionName: z.string(),
    /** The latest first. */
    sessions: z.array(
      z.object({
        heldOn: z.string(),
        startsMinute: z.number().int(),
        endsMinute: z.number().int(),
        state: z.enum(['open', 'submitted', 'cancelled']),
        /** How many students the section had on that day. */
        students: z.number().int(),
        absent: z.number().int(),
        late: z.number().int(),
        excused: z.number().int(),
        withoutStatus: z.number().int(),
        /** Nothing was submitted, and the class ended more than two hours ago. */
        missing: z.boolean(),
      }),
    ),
    /** What to ask for next, or null when these are the first ones. */
    older: z.string().nullable(),
  })
  .openapi('PastClassSessions');
export type PastSessions = z.infer<typeof PastSessionsSchema>;
