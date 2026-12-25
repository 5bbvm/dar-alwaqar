// Closed mode (T0.8d, D-107): after a restore the app stays closed until the erasures are repeated.
// Every API path, known or not, answers one fixed 503 before anything else runs, so a closed Worker
// never reads or writes the database for a request. The mode is a variable of the deployed version,
// never a database row: a restore would roll a row back. Health stays open, for the deploy checks.
import type { MiddlewareHandler } from 'hono';
import type { ServiceMode } from '../config/schema.ts';
import { problem } from './problem.ts';
import type { AppEnv } from './types.ts';

const OPEN_WHEN_CLOSED = '/api/health';

export function serviceMode(mode: ServiceMode): MiddlewareHandler<AppEnv> {
  return async (c, next) => {
    if (mode === 'closed' && c.req.path !== OPEN_WHEN_CLOSED) {
      return problem(c, 503, 'service_unavailable');
    }
    return next();
  };
}
