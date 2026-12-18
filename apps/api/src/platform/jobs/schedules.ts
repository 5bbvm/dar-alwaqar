// The cron schedules of both Workers, in UTC (T0.8d, D-107; D-108). `pnpm contract` checks every Wrangler
// environment against this list, and a test checks that every job runs on one of them.

export const EVERY_FIVE_MINUTES = '*/5 * * * *';
/** 03:30 in Amman, when nobody is signing in. */
export const DAILY = '30 0 * * *';

export const SCHEDULES = [EVERY_FIVE_MINUTES, DAILY] as const;

/** 03:00 in Amman, before the API's daily jobs. */
export const NIGHTLY_EXPORT = '0 0 * * *';
/** The schedules of the jobs Worker (D-108), in its own Wrangler configuration. */
export const JOBS_WORKER_SCHEDULES = [NIGHTLY_EXPORT] as const;

export type Schedule = (typeof SCHEDULES)[number] | (typeof JOBS_WORKER_SCHEDULES)[number];
