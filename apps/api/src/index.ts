// Worker entry. The configuration is validated at global scope: if it is invalid the Worker never
// loads, so no request is served (D-058). The bindings are checked on the first use of an isolate
// instead, because Cloudflare's upload check runs the global scope without a usable D1 binding
// (D-111). The Argon2 wasm instance is built at global scope, once per isolate (D-034).
// `scheduled` runs the cron jobs (D-107).

import { env as globalEnv } from 'cloudflare:workers';
import Argon2 from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { createApp, createJobs, createUnavailableApp } from './app.ts';
import { loadConfig, withConfigLog } from './platform/config/load.ts';
import { ConfigError, type ConfigIssue } from './platform/config/schema.ts';
import { createPasswordHasher } from './platform/crypto/password-hasher.ts';
import { requireD1 } from './platform/db/binding.ts';
import { createDatabase } from './platform/db/database.ts';
import type { ApiApp, AppDeps } from './platform/http/types.ts';
import { type CronEvent, createJobRunner } from './platform/jobs/runner.ts';
import {
  createAnalyticsReader,
  parseAnalyticsAccess,
} from './platform/observability/analytics-reader.ts';
import { requireErrorCounter } from './platform/observability/error-counter.ts';
import { createLogger } from './platform/observability/logger.ts';
import { createPushTransport } from './platform/push/transport.ts';
import { requireRateLimiter } from './platform/ratelimit/binding.ts';
import { requireObjectReader, requireObjectStore } from './platform/storage/binding.ts';
import type { ObjectStore } from './platform/storage/object-store.ts';

const logger = createLogger({ minLevel: 'info' });
const config = loadConfig(globalEnv, logger);
// Optional until the account holder creates the read-only token; the alert job says so (D-109).
const analyticsAccess = withConfigLog(() => parseAnalyticsAccess(globalEnv), logger);
const analytics = analyticsAccess === null ? null : createAnalyticsReader(analyticsAccess);
// The module is precompiled by the platform: Workers refuses to compile wasm from bytes at runtime.
const passwordHasher = createPasswordHasher(() => new Argon2(new WebAssembly.Instance(wasm)));

const push = createPushTransport({
  privateKey: config.vapidPrivateKey,
  subject: config.appOrigin,
});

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

interface Bound {
  readonly deps: AppDeps;
  readonly ledger: ObjectStore;
}

/**
 * The bindings, checked once per isolate (D-111). A missing binding is logged once, with every
 * missing key, and the result stays a `ConfigError` for the isolate's life: `fetch` then serves
 * only 503s and `scheduled` throws, so no job runs. Any other error is rethrown and retried.
 */
let bound: Bound | ConfigError | undefined;

function bindingsFor(env: unknown): Bound | ConfigError {
  if (bound !== undefined) return bound;
  const issues: ConfigIssue[] = [];
  const db = attempt(issues, () => createDatabase(requireD1(env, 'DB')));
  const loginIpLimiter = attempt(issues, () => requireRateLimiter(env, 'LOGIN_IP_LIMITER'));
  const ledger = attempt(issues, () => requireObjectStore(env, 'ERASURE_LEDGER'));
  const backups = attempt(issues, () => requireObjectReader(env, 'BACKUPS'));
  const reportIpLimiter = attempt(issues, () => requireRateLimiter(env, 'REPORT_IP_LIMITER'));
  const errors = attempt(issues, () => requireErrorCounter(env, 'ERRORS'));
  if (
    db === undefined ||
    loginIpLimiter === undefined ||
    ledger === undefined ||
    backups === undefined ||
    reportIpLimiter === undefined ||
    errors === undefined
  ) {
    logger.error({ event: 'config_invalid', issues });
    bound = new ConfigError(issues);
  } else {
    const deps = {
      config,
      db,
      passwordHasher,
      loginIpLimiter,
      backups,
      reportIpLimiter,
      errors,
      push,
    };
    bound = { deps, ledger };
  }
  return bound;
}

let app: ApiApp | undefined;
let runJobs: ((event: CronEvent) => Promise<void>) | undefined;

function appFor(env: unknown): ApiApp {
  if (app !== undefined) return app;
  const result = bindingsFor(env);
  app = result instanceof ConfigError ? createUnavailableApp(config) : createApp(result.deps);
  return app;
}

function jobsFor(env: unknown): (event: CronEvent) => Promise<void> {
  if (runJobs !== undefined) return runJobs;
  const result = bindingsFor(env);
  if (result instanceof ConfigError) throw result;
  runJobs = createJobRunner(createJobs(result.deps, result.ledger, analytics), {
    serviceMode: config.serviceMode,
    errors: result.deps.errors,
  });
  return runJobs;
}

export default {
  fetch(request, env, ctx) {
    return appFor(env).fetch(request, env, ctx);
  },
  async scheduled(event, env) {
    await jobsFor(env)(event);
  },
} satisfies ExportedHandler<Env>;
