// The error alert (T0.8e, D-106 answer 5, D-109): every five minutes, the counts of the last hour. Ten
// or more server errors raise one notice for every admin, at most once a day (maintainer's answer 12);
// the web app's errors are only a count in it, because anyone can send those. If the counts cannot be
// read, that is itself a notice (answer 11): an alarm that silently stopped is worse than none.
import { z } from 'zod';
import type { AppDeps } from '../../../platform/http/types.ts';
import type { ScheduledJob } from '../../../platform/jobs/job.ts';
import { EVERY_FIVE_MINUTES } from '../../../platform/jobs/schedules.ts';
import type { AnalyticsReader } from '../../../platform/observability/analytics-reader.ts';
import { systemNotice } from '../../audit/index.ts';

export const ERROR_THRESHOLD = 10;
export const WINDOW_MINUTES = 60;

/** One dataset per environment (`pnpm contract` checks the Wrangler files against this name). */
export const errorDataset = (environment: string): string => `dar_alwaqar_${environment}_errors`;

/** Analytics Engine answers 64-bit sums as strings, so both forms are read. */
const count = z.union([
  z.number().int().min(0),
  z
    .string()
    .regex(/^\d{1,15}$/)
    .transform(Number),
]);
const RowSchema = z.object({ source: z.string(), n: count });

export interface ErrorCounts {
  /** The API's requests and jobs. */
  readonly server: number;
  /** The web app's reports. */
  readonly app: number;
}

export async function readCounts(
  reader: AnalyticsReader,
  environment: string,
): Promise<ErrorCounts> {
  // Every value here is ours: the environment is one of three names, the window a constant.
  const rows = await reader.query(
    `SELECT blob1 AS source, SUM(_sample_interval) AS n FROM ${errorDataset(environment)} ` +
      `WHERE timestamp > NOW() - INTERVAL '${WINDOW_MINUTES}' MINUTE GROUP BY source`,
  );
  let server = 0;
  let app = 0;
  for (const row of rows) {
    const { source, n } = RowSchema.parse(row);
    if (source === 'api' || source === 'job') server += n;
    else if (source === 'browser') app += n;
  }
  return { server, app };
}

export function createAlertJob(
  deps: Pick<AppDeps, 'db' | 'config'>,
  reader: AnalyticsReader | null,
): ScheduledJob {
  const { environment } = deps.config;
  return {
    name: 'observability.alert',
    schedule: EVERY_FIVE_MINUTES,
    // While closed nobody can read a notice, and the service answers nothing worth counting.
    runsWhenClosed: false,
    async run(scope, now) {
      if (reader === null) {
        // On a developer's machine there is no account to read from.
        if (environment === 'development') return;
        scope.logger.warn({ event: 'errors.unreadable', reason: 'unset' });
        await deps.db.commit([
          systemNotice(scope, { action: 'service.alert', kind: 'alerting' }, now),
        ]);
        return;
      }
      let counts: ErrorCounts | null = null;
      // One retry: the next run is five minutes away, and one failed answer is not an outage.
      for (let attempt = 0; attempt < 2 && counts === null; attempt += 1) {
        try {
          counts = await readCounts(reader, environment);
        } catch {
          counts = null;
        }
      }
      if (counts === null) {
        // Logged and noticed, never thrown: a failed read is not an error to count.
        scope.logger.warn({ event: 'errors.unreadable', reason: 'failed' });
        await deps.db.commit([
          systemNotice(scope, { action: 'service.alert', kind: 'alerting' }, now),
        ]);
        return;
      }
      if (counts.server < ERROR_THRESHOLD) return;
      scope.logger.warn({ event: 'errors.burst', server: counts.server, app: counts.app });
      await deps.db.commit([
        systemNotice(
          scope,
          {
            action: 'service.errors',
            details: {
              errors: counts.server,
              appErrors: counts.app,
              windowMinutes: WINDOW_MINUTES,
            },
          },
          now,
        ),
      ]);
    },
  };
}
