// The enrollment module's contract (T1.3a, T1.3b, T1.4).
import { isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const PersonIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
const IdSchema = PersonIdSchema;
/** `YYYY-MM-DD` at the center. */
const DaySchema = z.string().refine(isCalendarDate);
/** How far back a day may be entered late. */
export const MAX_DAYS_BACK = 30;

const newEnrollment = { sectionId: IdSchema, startsOn: DaySchema };
export type NewEnrollment = z.infer<z.ZodObject<typeof newEnrollment>>;
/** More than any child has; it bounds the batch. */
const MAX_NEW_GUARDIANS = 4;

export const CreateStudentRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of creating a second child. */
    personId: PersonIdSchema,
    /** Checked by the people module's own rule in the service. */
    fullName: z.string().min(1).max(200),
    gender: z.enum(['male', 'female']),
    /** Existing parents, each once. Left out, the student has none yet. */
    guardianIds: z
      .array(PersonIdSchema)
      .max(MAX_NEW_GUARDIANS)
      .refine((ids) => new Set(ids).size === ids.length)
      .optional(),
    /** Left out, the student is in no section yet. */
    enrollment: z.strictObject(newEnrollment).optional(),
  })
  .openapi('CreateStudentRequest');
export type CreateStudentRequest = z.infer<typeof CreateStudentRequestSchema>;

export const StudentSchema = z
  .object({ personId: z.string(), fullName: z.string() })
  .openapi('Student');
export type Student = z.infer<typeof StudentSchema>;

export const EnrollmentRow = z.object({
  id: z.string(),
  studentId: z.string(),
  sectionId: z.string(),
  startsOn: z.string(),
  endsOn: z.string().nullable(),
});
/** One stay in a section: `endsOn` is the first day after it, null while it is open. */
export type Enrollment = z.infer<typeof EnrollmentRow>;

export const DatedStayRow = EnrollmentRow.extend({ createdAt: z.number().int() });
/** A stay, and when it was entered: later than its first day when it was entered late. */
export type DatedStay = z.infer<typeof DatedStayRow>;

/** Enrolling, or the section a student is transferred to and from which day. */
export const EnrollmentRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of written twice. */
    enrollmentId: IdSchema,
    ...newEnrollment,
  })
  .openapi('EnrollmentRequest');
export type EnrollmentRequest = z.infer<typeof EnrollmentRequestSchema>;

export const EndEnrollmentRequestSchema = z
  .strictObject({
    /** The first day the student is no longer in the section. */
    endsOn: DaySchema,
  })
  .openapi('EndEnrollmentRequest');

export const StudentParamsSchema = z.object({ studentId: PersonIdSchema });
export const EnrollmentParamsSchema = z.object({
  studentId: PersonIdSchema,
  enrollmentId: IdSchema,
});
export type EnrollmentTarget = z.infer<typeof EnrollmentParamsSchema>;

export const GuardianParamsSchema = z.object({
  studentId: PersonIdSchema,
  guardianId: PersonIdSchema,
});
