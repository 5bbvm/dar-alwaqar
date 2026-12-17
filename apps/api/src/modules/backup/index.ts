// The backup module's public entry point for the API (T0.8c, D-108): the download and the daily check.
// The export itself runs in the jobs Worker, through `jobs.ts`.
export { backupModule } from './routes.ts';
export { createFreshnessJob } from './service/latest.ts';
