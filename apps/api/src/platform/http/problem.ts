// RFC 9457 problem details (D-060). Titles are fixed per code, so no error detail reaches a client.
import type { ProblemCode } from '@dar-alwaqar/shared';
import { z } from '@hono/zod-openapi';
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AppEnv } from './types.ts';

export const PROBLEM_CONTENT_TYPE = 'application/problem+json';

export const PROBLEM_TITLES: { readonly [K in ProblemCode]: string } = {
  malformed_request: 'Malformed request',
  validation_failed: 'Validation failed',
  not_found: 'Not found',
  payload_too_large: 'Payload too large',
  unsupported_media_type: 'Unsupported media type',
  internal_error: 'Internal error',
  unauthenticated: 'Authentication required',
  forbidden: 'Forbidden',
  invalid_credentials: 'Invalid credentials',
  too_many_attempts: 'Too many attempts',
  password_change_required: 'Password change required',
  reauth_required: 'Re-authentication required',
  cross_origin_request: 'Cross-origin request refused',
  password_rejected: 'Password rejected',
  service_busy: 'Service busy',
  admin_login_unavailable: 'Administrator sign-in is not available yet',
  mfa_grant_required: 'Multi-factor authentication must be granted first',
  service_unavailable: 'Service unavailable',
  stale_version: 'Changed by someone else',
  temporary_password_expired: 'Temporary password expired',
  already_exists: 'Already exists',
  last_role: 'The last role stays',
  role_in_use: 'The role is still needed',
  name_taken: 'Name taken',
  schedule_overlap: 'Schedule overlaps',
  teacher_unavailable: 'Teacher unavailable',
  section_unavailable: 'Section unavailable',
  enrollment_overlap: 'Already in a section on these days',
  section_in_use: 'The section has students',
  closure_overlap: 'Those days are closed already',
  center_closed: 'The center is closed on that day',
  session_overlap: 'The section has a session at that time',
  session_submitted: 'The session has its attendance',
  session_not_restorable: 'The cancellation cannot be undone',
  session_not_open: 'The session takes no attendance now',
  roster_changed: 'The students of the section changed',
  attendance_recorded: 'The student has attendance on or after that day',
  evaluation_exists: 'The student has an evaluation in this session',
  guardian_unavailable: 'Not an active parent account',
};

export interface ProblemIssue {
  readonly path: string;
  readonly code: string;
}

export const ProblemSchema = z
  .object({
    type: z.literal('about:blank'),
    title: z.string(),
    status: z.number().int(),
    code: z.string(),
    requestId: z.string(),
    issues: z.array(z.object({ path: z.string(), code: z.string() })).optional(),
  })
  .openapi('Problem');

export interface AppErrorOptions {
  /** Sent as `Retry-After` (whole seconds), for 429 and 503. */
  readonly retryAfterSeconds?: number;
  /** Issue paths and codes only, never values. */
  readonly issues?: readonly ProblemIssue[];
}

/** An expected failure with a stable code; anything else becomes a 500. */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: ProblemCode;
  readonly options: AppErrorOptions;

  constructor(status: ContentfulStatusCode, code: ProblemCode, options: AppErrorOptions = {}) {
    super(code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.options = options;
  }
}

export function problem(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  code: ProblemCode,
  issues?: readonly ProblemIssue[],
  retryAfterSeconds?: number,
): Response {
  if (retryAfterSeconds !== undefined) c.header('Retry-After', String(retryAfterSeconds));
  const body = {
    type: 'about:blank',
    title: PROBLEM_TITLES[code],
    status,
    code,
    requestId: c.var.scope.trace.requestId,
    ...(issues === undefined ? {} : { issues }),
  };
  return c.body(JSON.stringify(body), status, { 'Content-Type': PROBLEM_CONTENT_TYPE });
}
