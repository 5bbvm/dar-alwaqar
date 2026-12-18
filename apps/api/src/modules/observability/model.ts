// What the web app may report (T0.8e, D-109): closed lists and capped integers only. No message, stack,
// address, path, ID or free text exists in either schema, so a report cannot carry personal data.
import { z } from '@hono/zod-openapi';

/** Where in the app the report comes from: the screen family, never a path. */
export const REPORT_AREAS = [
  'start',
  'login',
  'step',
  'student',
  'teacher',
  'parent',
  'admin',
] as const;

/**
 * How the error surfaced. `network` is a failed request (mobile data drops): logged and kept apart,
 * never counted towards an alert (D-109).
 */
export const ERROR_REPORT_KINDS = ['render', 'uncaught', 'rejection', 'chunk', 'network'] as const;

/** The error's constructor name, from a closed list; anything else is `other`. */
export const ERROR_NAMES = [
  'TypeError',
  'ReferenceError',
  'RangeError',
  'SyntaxError',
  'ChunkLoadError',
  'other',
] as const;

/** The entry script's content hash, which names the release without naming a person. */
const RELEASE = /^[A-Za-z0-9_-]{8}$/;

export const ErrorReportSchema = z
  .strictObject({
    kind: z.enum(ERROR_REPORT_KINDS),
    name: z.enum(ERROR_NAMES),
    area: z.enum(REPORT_AREAS),
    release: z.string().regex(RELEASE).nullable(),
  })
  .openapi('ErrorReport');

/** The longest LCP or INP kept, in milliseconds: anything slower is "a minute". */
export const MAX_VITAL_MS = 60_000;
/** CLS in thousandths, capped at 10. */
export const MAX_CLS_MILLI = 10_000;

const vitalMs = z.number().int().min(0).max(MAX_VITAL_MS);

export const VitalsReportSchema = z
  .strictObject({
    area: z.enum(REPORT_AREAS),
    /** `phone`: a coarse pointer on a narrow screen. Nothing finer, so no device can be told apart. */
    device: z.enum(['phone', 'other']),
    lcpMs: vitalMs.optional(),
    inpMs: vitalMs.optional(),
    clsMilli: z.number().int().min(0).max(MAX_CLS_MILLI).optional(),
  })
  .openapi('VitalsReport');

/** Above the size of any valid report, far below the API's 100 KB. */
export const REPORT_BODY_LIMIT_BYTES = 1_000;
