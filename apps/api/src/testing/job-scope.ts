// A job's scope for tests: a logger whose lines are kept and parsed, and a fresh cron trace.
import { startTrace } from '@dar-alwaqar/shared';
import { randomId } from '../platform/crypto/tokens.ts';
import type { RequestScope } from '../platform/http/types.ts';
import { createLogger } from '../platform/observability/logger.ts';

export function jobScope(): { readonly scope: RequestScope; events(): Record<string, unknown>[] } {
  const lines: string[] = [];
  const logger = createLogger({ minLevel: 'info', sink: (_level, line) => lines.push(line) });
  return {
    scope: { logger, trace: startTrace('cron', randomId()) },
    events: () => lines.map((line) => JSON.parse(line) as Record<string, unknown>),
  };
}
