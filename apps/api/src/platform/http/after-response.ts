// Work that the answer does not wait for (T3.2): the runtime keeps the Worker alive for it, at most 30 seconds. It
// must be safe to lose, such as a push that the next job sends. A failure is logged and never reaches the caller.
import type { Context } from 'hono';
import { stackFrames } from '../observability/logger.ts';
import type { AppEnv } from './types.ts';

export function afterResponse(c: Context<AppEnv>, name: string, work: () => Promise<void>): void {
  let context: { waitUntil(work: Promise<unknown>): void };
  try {
    context = c.executionCtx;
  } catch {
    // Only outside the Worker, in tests that pass no context: nothing would keep the work alive.
    return;
  }
  const { logger } = c.var.scope;
  context.waitUntil(
    work().catch((error: unknown) => {
      logger.error({
        event: 'job.failed',
        job: name,
        errorName: error instanceof Error ? error.name : 'unknown',
        frames: stackFrames(error),
      });
    }),
  );
}
