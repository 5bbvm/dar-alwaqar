// The jobs Worker's entry (T0.8c, D-108): the nightly backup, apart from the API because the encryption
// library does not fit the API's bundle, then the audit log's digest (T0.8e, D-109). It has no request handler. As in `index.ts`, an invalid
// configuration or a missing binding stops it from loading (D-058).
import { env } from 'cloudflare:workers';
import { createDigestJob } from './modules/audit/jobs.ts';
import { createExportJob } from './modules/backup/jobs.ts';
import { parseJobsConfig } from './platform/config/jobs-schema.ts';
import { withConfigLog } from './platform/config/load.ts';
import { createAgeEncryptor } from './platform/crypto/age.ts';
import { loadDatabase } from './platform/db/binding.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import { createLogger } from './platform/observability/logger.ts';
import { loadObjectReader, loadObjectStore } from './platform/storage/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = withConfigLog(() => parseJobsConfig(env), logger);

const db = loadDatabase(env, logger);
const store = loadObjectStore(env, 'BACKUPS', logger);
const exportJob = createExportJob({
  db,
  store,
  environment: config.environment,
  encrypt: config.backupRecipient === null ? null : createAgeEncryptor(config.backupRecipient),
});
// Second, and on its own: it runs whether or not the backup succeeded.
const digestJob = createDigestJob({ db, store, reader: loadObjectReader(env, 'BACKUPS', logger) });
const runJobs = createJobRunner([exportJob, digestJob], { serviceMode: config.serviceMode });

export default { scheduled: (event: CronEvent): Promise<void> => runJobs(event) };
