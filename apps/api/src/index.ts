// Worker entry. The configuration, the D1, R2 and rate-limit bindings are validated at
// global scope: if any is invalid the Worker never loads, so no request is served (D-058). The
// Argon2 wasm instance is also built here, once per isolate (D-034). `scheduled` runs the cron jobs
// (D-107).

import { env } from 'cloudflare:workers';
import Argon2 from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { createApp, createJobs } from './app.ts';
import { loadConfig, withConfigLog } from './platform/config/load.ts';
import { createPasswordHasher } from './platform/crypto/password-hasher.ts';
import { loadDatabase } from './platform/db/binding.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import {
  createAnalyticsReader,
  parseAnalyticsAccess,
} from './platform/observability/analytics-reader.ts';
import { loadErrorCounter } from './platform/observability/error-counter.ts';
import { createLogger } from './platform/observability/logger.ts';
import { loadRateLimiter } from './platform/ratelimit/binding.ts';
import { loadObjectReader, loadObjectStore } from './platform/storage/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = loadConfig(env, logger);
const db = loadDatabase(env, logger);
const loginIpLimiter = loadRateLimiter(env, 'LOGIN_IP_LIMITER', logger);
const ledger = loadObjectStore(env, 'ERASURE_LEDGER', logger);
const backups = loadObjectReader(env, 'BACKUPS', logger);
const reportIpLimiter = loadRateLimiter(env, 'REPORT_IP_LIMITER', logger);
const errors = loadErrorCounter(env, 'ERRORS', logger);
// Optional until the account holder creates the read-only token; the alert job says so (D-109).
const analyticsAccess = withConfigLog(() => parseAnalyticsAccess(env), logger);
const analytics = analyticsAccess === null ? null : createAnalyticsReader(analyticsAccess);
// The module is precompiled by the platform: Workers refuses to compile wasm from bytes at runtime.
const passwordHasher = createPasswordHasher(() => new Argon2(new WebAssembly.Instance(wasm)));

const deps = { config, db, passwordHasher, loginIpLimiter, backups, reportIpLimiter, errors };
const runJobs = createJobRunner(createJobs(deps, ledger, analytics), {
  serviceMode: config.serviceMode,
  errors,
});

export default {
  fetch: createApp(deps).fetch,
  scheduled: (event: CronEvent): Promise<void> => runJobs(event),
};
