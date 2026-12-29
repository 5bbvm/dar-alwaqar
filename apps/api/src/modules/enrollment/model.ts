// The enrollment module's contract (T1.3a, T1.3b).
import { z } from '@hono/zod-openapi';

const PersonIdSchema = z.string().regex(/^[0-9a-f]{32}$/);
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
  })
  .openapi('CreateStudentRequest');
export type CreateStudentRequest = z.infer<typeof CreateStudentRequestSchema>;

export const StudentSchema = z
  .object({ personId: z.string(), fullName: z.string() })
  .openapi('Student');
export type Student = z.infer<typeof StudentSchema>;

export const GuardianParamsSchema = z.object({
  studentId: PersonIdSchema,
  guardianId: PersonIdSchema,
});
