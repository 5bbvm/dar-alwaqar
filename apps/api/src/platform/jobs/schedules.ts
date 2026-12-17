// The cron schedules of the Worker, in UTC (T0.8d, D-107). `pnpm contract` checks every Wrangler
// environment against this list, and a test checks that every job runs on one of them.

/** 03:30 in Amman, when nobody is signing in. */
export const DAILY = '30 0 * * *';

export const SCHEDULES = [DAILY] as const;
export type Schedule = (typeof SCHEDULES)[number];
