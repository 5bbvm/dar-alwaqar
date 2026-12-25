// The jobs Worker's entry (T0.8c, D-108): the nightly backup, apart from the API because the encryption
// library does not fit the API's bundle. It has no request handler. As in `index.ts`, an invalid
// configuration stops it from loading (D-058), and the bindings are checked on the first run of an
// isolate (D-111): a missing one is logged once and every run throws, so no job runs.
import { env as globalEnv } from 'cloudflare:workers';
import { createExportJob } from './modules/backup/jobs.ts';
import { parseJobsConfig } from './platform/config/jobs-schema.ts';
import { withConfigLog } from './platform/config/load.ts';
import { ConfigError, type ConfigIssue } from './platform/config/schema.ts';
import { createAgeEncryptor } from './platform/crypto/age.ts';
import { requireD1 } from './platform/db/binding.ts';
import { createDatabase } from './platform/db/database.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import { createLogger } from './platform/observability/logger.ts';
import { requireObjectStore } from './platform/storage/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = withConfigLog(() => parseJobsConfig(globalEnv), logger);
const encrypt = config.backupRecipient === null ? null : createAgeEncryptor(config.backupRecipient);

/** Runs one binding check, collecting its issues instead of stopping at the first. */
function attempt<T>(issues: ConfigIssue[], load: () => T): T | undefined {
  try {
    return load();
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    issues.push(...error.issues);
    return undefined;
  }
}

let runJobs: ((event: CronEvent) => Promise<void>) | ConfigError | undefined;

function jobsFor(env: unknown): (event: CronEvent) => Promise<void> {
  if (runJobs === undefined) {
    const issues: ConfigIssue[] = [];
    const db = attempt(issues, () => createDatabase(requireD1(env, 'DB')));
    const store = attempt(issues, () => requireObjectStore(env, 'BACKUPS'));
    if (db === undefined || store === undefined) {
      logger.error({ event: 'config_invalid', issues });
      runJobs = new ConfigError(issues);
    } else {
      const exportJob = createExportJob({ db, store, environment: config.environment, encrypt });
      runJobs = createJobRunner([exportJob], { serviceMode: config.serviceMode });
    }
  }
  if (runJobs instanceof ConfigError) throw runJobs;
  return runJobs;
}

export default {
  async scheduled(event, env) {
    await jobsFor(env)(event);
  },
} satisfies ExportedHandler;
