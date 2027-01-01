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
        /** Null until the attendance is submitted. */
        status: z.enum(STATUSES).nullable(),
      }),
    ),
    /** What to send with the attendance; null when none can be sent. */
    rosterHash: z.string().nullable(),
  })
  .openapi('SessionAttendance');
export type SessionAttendance = z.infer<typeof SessionAttendanceSchema>;
