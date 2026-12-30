// The jobs Worker's entry (T0.8c, D-108): the nightly backup, apart from the API because the encryption
// library does not fit the API's bundle, then the audit log's digest (T0.8e, D-109). It has no
// request handler. As in `index.ts`, an invalid configuration stops it from loading (D-058), and the
// bindings are checked on the first run of an isolate (D-111): a missing one is logged once and every
// run throws, so no job runs.
import { env as globalEnv } from 'cloudflare:workers';
import { createDigestJob, systemNotice } from './modules/audit/jobs.ts';
import { createExportJob } from './modules/backup/jobs.ts';
import { parseJobsConfig } from './platform/config/jobs-schema.ts';
import { withConfigLog } from './platform/config/load.ts';
import { ConfigError, type ConfigIssue } from './platform/config/schema.ts';
import { createAgeEncryptor, keyFingerprint } from './platform/crypto/age.ts';
import { requireD1 } from './platform/db/binding.ts';
import { createDatabase } from './platform/db/database.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import { createLogger } from './platform/observability/logger.ts';
import { requireBucket } from './platform/storage/binding.ts';
import { createObjectReader, createObjectStore } from './platform/storage/object-store.ts';

const logger = createLogger({ minLevel: 'info' });
const config = withConfigLog(() => parseJobsConfig(globalEnv), logger);
const recipient = config.backupRecipient;
const encryption =
  recipient === null
    ? null
    : { encrypt: createAgeEncryptor(recipient), fingerprint: () => keyFingerprint(recipient) };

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
    // One bucket, checked once, seen as a store by the export and as a reader by the digest.
    const bucket = attempt(issues, () => requireBucket(env, 'BACKUPS'));
    if (db === undefined || bucket === undefined) {
      logger.error({ event: 'config_invalid', issues });
      runJobs = new ConfigError(issues);
    } else {
      const store = createObjectStore(bucket);
      const exportJob = createExportJob({
        db,
        store,
        environment: config.environment,
        encryption,
        alert: async (scope, now) => {
          await db.commit([
            systemNotice(scope, { action: 'service.alert', kind: 'backup_missing' }, now),
          ]);
        },
      });
      // Second, and on its own: it runs whether or not the backup succeeded.
      const digestJob = createDigestJob({ db, store, reader: createObjectReader(bucket) });
      runJobs = createJobRunner([exportJob, digestJob], { serviceMode: config.serviceMode });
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
