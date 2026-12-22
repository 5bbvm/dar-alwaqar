// Worker entry. The configuration is validated at global scope: if it is invalid the Worker never
// loads, so no request is served (D-058). The bindings are checked on the first use of an isolate
// instead, because Cloudflare's upload check runs the global scope without a usable D1 binding
// (D-111). The Argon2 wasm instance is built at global scope, once per isolate (D-034).

import { env as globalEnv } from 'cloudflare:workers';
import Argon2 from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { createApp, createUnavailableApp } from './app.ts';
import { loadConfig } from './platform/config/load.ts';
import { ConfigError, type ConfigIssue } from './platform/config/schema.ts';
import { createPasswordHasher } from './platform/crypto/password-hasher.ts';
import { requireD1 } from './platform/db/binding.ts';
import { createDatabase } from './platform/db/database.ts';
import type { ApiApp, AppDeps } from './platform/http/types.ts';
import { createLogger } from './platform/observability/logger.ts';
import { requireRateLimiter } from './platform/ratelimit/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = loadConfig(globalEnv, logger);
// The module is precompiled by the platform: Workers refuses to compile wasm from bytes at runtime.
const passwordHasher = createPasswordHasher(() => new Argon2(new WebAssembly.Instance(wasm)));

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

/**
 * The deps from the bindings, built once per isolate (D-111). A missing binding is logged once,
 * with every missing key, and the result stays a `ConfigError` for the isolate's life: a handler
 * that gets one serves nothing. Any other error is rethrown and retried on the next use.
 */
let deps: AppDeps | ConfigError | undefined;

function depsFor(env: unknown): AppDeps | ConfigError {
  if (deps !== undefined) return deps;
  const issues: ConfigIssue[] = [];
  const db = attempt(issues, () => createDatabase(requireD1(env, 'DB')));
  const loginIpLimiter = attempt(issues, () => requireRateLimiter(env, 'LOGIN_IP_LIMITER'));
  if (db === undefined || loginIpLimiter === undefined) {
    logger.error({ event: 'config_invalid', issues });
    deps = new ConfigError(issues);
  } else {
    deps = { config, db, passwordHasher, loginIpLimiter };
  }
  return deps;
}

let app: ApiApp | undefined;

function appFor(env: unknown): ApiApp {
  if (app !== undefined) return app;
  const built = depsFor(env);
  app = built instanceof ConfigError ? createUnavailableApp(config) : createApp(built);
  return app;
}

export default {
  fetch(request, env, ctx) {
    return appFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
