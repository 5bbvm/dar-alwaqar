// Dependencies for tests. `NO_DB_DEPS` is for tests whose routes never reach the database or a
// hash: every such call throws. Tests that do use them build their own deps (see harness.ts).

import type { AppConfig } from '../platform/config/schema.ts';
import { toBase64Url } from '../platform/crypto/encoding.ts';
import { UNAVAILABLE_PASSWORD_HASHER } from '../platform/crypto/password-hasher.ts';
import { UNAVAILABLE_DATABASE } from '../platform/db/unavailable.ts';
import type { AppDeps } from '../platform/http/types.ts';
import { NO_ERROR_COUNTER } from '../platform/observability/error-counter.ts';
import { NO_PUSH } from '../platform/push/transport.ts';
import { UNAVAILABLE_RATE_LIMITER } from '../platform/ratelimit/binding.ts';
import { UNAVAILABLE_OBJECT_READER } from '../platform/storage/object-store.ts';

/** The one origin the test apps accept state-changing requests from. */
export const TEST_APP_ORIGIN = 'https://app.test';

const randomKey = (): string =>
  btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));

/** A configuration with keys generated for this run: no secret is ever committed. */
export function testConfig(overrides: Partial<AppConfig> = {}): AppConfig {
  return {
    environment: 'production',
    appOrigin: TEST_APP_ORIGIN,
    serviceMode: 'open',
    authThrottleKey: btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))),
    mfaTotpKeys: `t1:${randomKey()}`,
    mfaRecoveryKeys: `r1:${randomKey()}`,
    notesKeys: `n1:${randomKey()}`,
    vapidPrivateKey: toBase64Url(crypto.getRandomValues(new Uint8Array(32))),
    ...overrides,
  };
}

export const NO_DB_DEPS: AppDeps = {
  config: testConfig(),
  db: UNAVAILABLE_DATABASE,
  passwordHasher: UNAVAILABLE_PASSWORD_HASHER,
  loginIpLimiter: UNAVAILABLE_RATE_LIMITER,
  backups: UNAVAILABLE_OBJECT_READER,
  reportIpLimiter: UNAVAILABLE_RATE_LIMITER,
  errors: NO_ERROR_COUNTER,
  push: NO_PUSH,
};
