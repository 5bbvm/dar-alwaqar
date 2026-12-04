// Worker entry. The configuration, the D1 binding and the rate-limit binding are validated at
// global scope: if any is invalid the Worker never loads, so no request is served (D-058). The
// Argon2 wasm instance is also built here, once per isolate (D-034).

import { env } from 'cloudflare:workers';
import Argon2 from '@phi-ag/argon2';
import wasm from '@phi-ag/argon2/argon2.wasm';
import { createApp } from './app.ts';
import { loadConfig } from './platform/config/load.ts';
import { createPasswordHasher } from './platform/crypto/password-hasher.ts';
import { loadDatabase } from './platform/db/binding.ts';
import { createLogger } from './platform/observability/logger.ts';
import { loadRateLimiter } from './platform/ratelimit/binding.ts';

const logger = createLogger({ minLevel: 'info' });
const config = loadConfig(env, logger);
const db = loadDatabase(env, logger);
const loginIpLimiter = loadRateLimiter(env, 'LOGIN_IP_LIMITER', logger);
// The module is precompiled by the platform: Workers refuses to compile wasm from bytes at runtime.
const passwordHasher = createPasswordHasher(() => new Argon2(new WebAssembly.Instance(wasm)));

export default createApp({ config, db, passwordHasher, loginIpLimiter });
