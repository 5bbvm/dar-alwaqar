// The jobs Worker's entry (T0.8c, D-108): the nightly backup, apart from the API because the encryption
// library does not fit the API's bundle. It has no request handler. As in `index.ts`, an invalid
// configuration or a missing binding stops it from loading (D-058).
import { env } from 'cloudflare:workers';
import { createExportJob } from './modules/backup/jobs.ts';
import { parseJobsConfig } from './platform/config/jobs-schema.ts';
import { withConfigLog } from './platform/config/load.ts';
import { createAgeEncryptor } from './platform/crypto/age.ts';
import { loadDatabase } from './platform/db/binding.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import { createLogger } from './platform/observability/logger.ts';
import { loadObjectStore } from './platform/storage/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = withConfigLog(() => parseJobsConfig(env), logger);

const exportJob = createExportJob({
  db: loadDatabase(env, logger),
  store: loadObjectStore(env, 'BACKUPS', logger),
  environment: config.environment,
  encrypt: config.backupRecipient === null ? null : createAgeEncryptor(config.backupRecipient),
});
const runJobs = createJobRunner([exportJob], { serviceMode: config.serviceMode });

export default { scheduled: (event: CronEvent): Promise<void> => runJobs(event) };
