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

/** An expected failure with a stable code; anything else becomes a 500. */
export class AppError extends Error {
  readonly status: ContentfulStatusCode;
  readonly code: ProblemCode;

  constructor(status: ContentfulStatusCode, code: ProblemCode) {
    super(code);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
  }
}

export function problem(
  c: Context<AppEnv>,
  status: ContentfulStatusCode,
  code: ProblemCode,
  issues?: readonly ProblemIssue[],
): Response {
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
