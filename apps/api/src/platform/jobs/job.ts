// The scheduled-job port (T0.8d, D-107). A module builds its job; the composition root lists it.
import type { RequestScope } from '../http/types.ts';
import type { Schedule } from './schedules.ts';

export interface ScheduledJob {
  /** A fixed name for the logs. */
  readonly name: string;
  readonly schedule: Schedule;
  /**
   * Whether the job runs while the service is closed (after a restore, before the erasures are
   * repeated). `false` for every job that reads or copies personal data: it would copy erased people.
   */
  readonly runsWhenClosed: boolean;
  /** One run, with its own trace. A thrown error is logged and never stops the next job. */
  run(scope: RequestScope, now: number): Promise<void>;
}
