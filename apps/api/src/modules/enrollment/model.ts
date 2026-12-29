// The enrollment module's contract (T1.3a).
import { z } from '@hono/zod-openapi';

export const CreateStudentRequestSchema = z
  .strictObject({
    /** Random, made by the browser: a repeated request is refused instead of creating a second child. */
    personId: z.string().regex(/^[0-9a-f]{32}$/),
    /** Checked by the people module's own rule in the service. */
    fullName: z.string().min(1).max(200),
    gender: z.enum(['male', 'female']),
  })
  .openapi('CreateStudentRequest');
export type CreateStudentRequest = z.infer<typeof CreateStudentRequestSchema>;

export const StudentSchema = z
  .object({ personId: z.string(), fullName: z.string() })
  .openapi('Student');
export type Student = z.infer<typeof StudentSchema>;
