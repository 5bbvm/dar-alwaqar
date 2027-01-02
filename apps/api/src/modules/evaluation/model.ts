// The evaluation's contract (T2.4, D-137): three grades and a note for a student who attended, and the next
// assignment. Each grade is optional, but an evaluation says something.
import { isCalendarDate } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';

const IdSchema = z.string().regex(/^[0-9a-f]{32}$/);

/** One student in one session, named as the attendance's routes do. */
export const StudentInSessionParamsSchema = z.object({
  sectionId: IdSchema,
  heldOn: z.string().refine(isCalendarDate),
  /** Minutes from midnight at the center. */
  startsMinute: z.coerce.number().int().min(0).max(1439),
  studentId: IdSchema,
});

export const SUBJECTS = ['memorization', 'tajweed', 'behavior'] as const;
export type Subject = (typeof SUBJECTS)[number];
/** 1 is the best of four. */
const GradeSchema = z.number().int().min(1).max(4).nullable();
const grades = { memorization: GradeSchema, tajweed: GradeSchema, behavior: GradeSchema };
export type Grades = Readonly<Record<Subject, number | null>>;

export const NOTE_MAX_LENGTH = 300;
export const ASSIGNMENT_MAX_LENGTH = 200;
/** Only a limit on the request: the service measures the text in its stored form. */
const typed = (length: number) => z.string().max(length * 2);

/**
 * What a teacher typed, in one form: NFC, only line breaks as control characters, no invisible marks (phones
 * add them around Arabic), nothing at the ends. Unicode counts a few visible Arabic signs among the marks, such as
 * the end of a verse (U+06DD): they stay. Null when nothing is left; undefined when it is refused.
 */
export function cleanText(text: string, maxLength: number): string | null | undefined {
  if (!text.isWellFormed()) return undefined;
  const clean = text
    .normalize('NFC')
    .replace(/\r\n?|[\p{Zl}\p{Zp}]/gu, '\n')
    .replace(/\t/g, ' ')
    .replace(/(?![\n\u0600-\u0605\u06dd\u0890\u0891\u08e2])[\p{Cc}\p{Cf}]/gu, '')
    .trim();
  if (clean.length > maxLength) return undefined;
  return clean === '' ? null : clean;
}

export const SaveEvaluationRequestSchema = z
  .strictObject({
    ...grades,
    note: typed(NOTE_MAX_LENGTH).nullable(),
    /** As read; null for a student who has no evaluation yet. */
    version: z.number().int().min(1).nullable(),
  })
  .openapi('SaveEvaluationRequest');
export type SaveEvaluationRequest = z.infer<typeof SaveEvaluationRequestSchema>;

export const AssignmentSchema = z
  .object({
    assignmentId: z.string(),
    /** Null when its key is missing: the text is not available now. */
    text: z.string().nullable(),
  })
  .openapi('Assignment');
export type Assignment = z.infer<typeof AssignmentSchema>;

export const StudentEvaluationSchema = z
  .object({
    studentId: z.string(),
    fullName: z.string(),
    status: z.enum(['present', 'absent', 'late', 'excused']),
    evaluation: z
      .object({
        ...grades,
        note: z.string().nullable(),
        /** There is a note, and its text cannot be read now. Nothing can be saved over it. */
        noteUnavailable: z.boolean(),
        version: z.number().int(),
      })
      .nullable(),
    /** The caller teaches the student now, so they see and replace the next assignment. */
    assignable: z.boolean(),
    assignment: AssignmentSchema.nullable(),
  })
  .openapi('StudentEvaluation');
export type StudentEvaluation = z.infer<typeof StudentEvaluationSchema>;

export const StudentParamsSchema = z.object({ studentId: IdSchema });

export const ReplaceAssignmentRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is known, and not written twice. */
    assignmentId: IdSchema,
    text: typed(ASSIGNMENT_MAX_LENGTH),
    /** The current assignment, as read; null when there was none. */
    replaces: IdSchema.nullable(),
  })
  .openapi('ReplaceAssignmentRequest');
export type ReplaceAssignmentRequest = z.infer<typeof ReplaceAssignmentRequestSchema>;
