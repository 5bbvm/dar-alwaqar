// Runs the jobs of one cron trigger (T0.8d, D-107): in the order of the list, each with its own trace
// and one line about its outcome. The jobs share the invocation's CPU limit, and running out of it stops the
// remaining ones, so the list puts the most important job first.
import { startTrace } from '@dar-alwaqar/shared';
import type { ServiceMode } from '../config/schema.ts';
import { newTraceId } from '../http/request-context.ts';
import type { ErrorCounter } from '../observability/error-counter.ts';
import { createLogger, type LogSink, stackFrames } from '../observability/logger.ts';
import type { ScheduledJob } from './job.ts';

export interface JobRunnerOptions {
  readonly serviceMode: ServiceMode;
  readonly sink?: LogSink;
  /** Counts failures for the alert (D-109). The jobs Worker has none: its absence is checked instead. */
  readonly errors?: ErrorCounter;
}

/** The part of a cron event the runner reads. */
export interface CronEvent {
  readonly cron: string;
  /** When the trigger was due. Absent in tests that do not care. */
  readonly scheduledTime?: number;
}

/**
 * The time every job of one run is given: the trigger's scheduled time, so a daily job's runs are
 * exactly a day apart, however long the jobs before it took. A "once a day" condition then never
 * swallows the next day's run (D-109).
 */
const runTime = (scheduledTime: number | undefined): number =>
  scheduledTime !== undefined && Number.isSafeInteger(scheduledTime) && scheduledTime > 0
    ? scheduledTime
    : Date.now();

export function createJobRunner(
  jobs: readonly ScheduledJob[],
  options: JobRunnerOptions,
): (event: CronEvent) => Promise<void> {
  return async ({ cron, scheduledTime }) => {
    const now = runTime(scheduledTime);
    const due = jobs.filter((job) => job.schedule === cron);
    if (due.length === 0) {
      // A schedule left behind by another version, for example after a rollback.
      createLogger({
        minLevel: 'info',
        trace: startTrace('cron', newTraceId()),
        ...(options.sink === undefined ? {} : { sink: options.sink }),
      }).error({ event: 'job.unknown_schedule' });
      options.errors?.count('job', 'unknown_schedule');
      throw new Error('No job runs on this schedule.');
    }
    let failed = 0;
    for (const job of due) {
      const trace = startTrace('cron', newTraceId());
      const logger = createLogger({
        minLevel: 'info',
        trace,
        ...(options.sink === undefined ? {} : { sink: options.sink }),
      });
      if (options.serviceMode === 'closed' && !job.runsWhenClosed) {
        logger.info({ event: 'job.skipped', job: job.name, reason: 'closed' });
        continue;
      }
      const started = Date.now();
      try {
        await job.run({ trace, logger }, now);
        logger.info({ event: 'job.completed', job: job.name, durationMs: Date.now() - started });
      } catch (error) {
        failed += 1;
        options.errors?.count('job', 'job_failed');
        logger.error({
          event: 'job.failed',
          job: job.name,
          // The name and the frames only: a message can carry data (D-060).
          errorName: error instanceof Error ? error.name : 'unknown',
          frames: stackFrames(error),
        });
      }
    }
    // Cloudflare then shows the run as failed. The message is fixed: the details are in our log.
    if (failed > 0) throw new Error('A scheduled job failed.');
  };
}
