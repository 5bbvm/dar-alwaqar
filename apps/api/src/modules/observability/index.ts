// The observability module's public entry point (T0.8e, D-109): the web app's reports and the alert job.

export { observabilityModule } from './routes.ts';
export { createAlertJob } from './service/alert.ts';
