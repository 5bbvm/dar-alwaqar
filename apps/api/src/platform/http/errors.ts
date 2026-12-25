// Every failure becomes problem+json (D-060). HTTPException bodies and messages are never used.
import type { ProblemCode } from '@dar-alwaqar/shared';
import type { Hook } from '@hono/zod-openapi';
import type { Context, ErrorHandler, MiddlewareHandler, NotFoundHandler } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ErrorCounter } from '../observability/error-counter.ts';
import { stackFrames } from '../observability/logger.ts';
import { AppError, problem } from './problem.ts';
import type { AppEnv } from './types.ts';

const HTTP_EXCEPTION_CODES: Readonly<Partial<Record<number, ProblemCode>>> = {
  400: 'malformed_request',
  404: 'not_found',
  413: 'payload_too_large',
  415: 'unsupported_media_type',
};

/** Every unexpected failure is logged and counted (D-109); an expected one is a problem response. */
export const createOnError =
  (errors: ErrorCounter): ErrorHandler<AppEnv> =>
  (error, c) => {
    if (error instanceof AppError) {
      const { issues, retryAfterSeconds } = error.options;
      return problem(c, error.status, error.code, issues, retryAfterSeconds);
    }
    if (error instanceof HTTPException) {
      const code = HTTP_EXCEPTION_CODES[error.status];
      if (code !== undefined) return problem(c, error.status, code);
    }
    c.var.scope.logger.error({
      event: 'request_failed',
      errorName: error instanceof Error ? error.name : typeof error,
      frames: stackFrames(error),
    });
    errors.count('api', 'request_failed');
    return problem(c, 500, 'internal_error');
  };

export const notFound: NotFoundHandler<AppEnv> = (c) => problem(c, 404, 'not_found');

/** Request validation failures: issue paths and codes only, never values or messages. */
export const validationHook: Hook<unknown, AppEnv, string, unknown> = (result, c) => {
  if (result.success) return undefined;
  return problem(
    c,
    400,
    'validation_failed',
    result.error.issues.map((issue) => ({
      path: issue.path.map(String).join('.'),
      code: issue.code,
    })),
  );
};

export function payloadTooLarge(c: Context<AppEnv>): Response {
  return problem(c, 413, 'payload_too_large');
}

/** A thrown value that was not an Error; its content is never kept. */
export class NonErrorThrown extends Error {
  constructor() {
    super('A non-Error value was thrown');
    this.name = 'NonErrorThrown';
  }
}

/**
 * Hono hands only Error instances to onError, so a thrown string or object would escape to the
 * runtime, which logs it. Registered innermost, this turns any other value into a NonErrorThrown,
 * dropping its content, so every failure becomes a problem response with the full header set.
 */
export const normalizeThrown: MiddlewareHandler<AppEnv> = async (_c, next) => {
  try {
    await next();
  } catch (error) {
    throw error instanceof Error ? error : new NonErrorThrown();
  }
};
