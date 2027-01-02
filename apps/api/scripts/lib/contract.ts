// The API contract (D-059): generated from the route definitions, never written by hand.

import { createApp } from '../../src/app.ts';
import { UNAVAILABLE_PASSWORD_HASHER } from '../../src/platform/crypto/password-hasher.ts';
import { UNAVAILABLE_DATABASE } from '../../src/platform/db/unavailable.ts';
import { NO_ERROR_COUNTER } from '../../src/platform/observability/error-counter.ts';
import { NO_PUSH } from '../../src/platform/push/transport.ts';
import { UNAVAILABLE_RATE_LIMITER } from '../../src/platform/ratelimit/binding.ts';
import { UNAVAILABLE_OBJECT_READER } from '../../src/platform/storage/object-store.ts';

export const CONTRACT_INFO = { title: 'Dar Al-Waqar API', version: '0.0.0' } as const;

/** Recursively sorts object keys, so the committed file changes only when the contract does. */
export function sortKeys(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((key) => [key, sortKeys((value as Record<string, unknown>)[key])]),
    );
  }
  return value;
}

/** The OpenAPI 3.1 document as committed: sorted keys, two-space indent, trailing newline. */
export function buildContract(): string {
  const app = createApp({
    // Nothing here is used: the contract build only reads the route definitions.
    config: {
      environment: 'production',
      appOrigin: 'https://app.example.com',
      serviceMode: 'open',
      authThrottleKey: '',
      mfaTotpKeys: '',
      mfaRecoveryKeys: '',
      notesKeys: '',
      vapidPrivateKey: '',
    },
    db: UNAVAILABLE_DATABASE,
    passwordHasher: UNAVAILABLE_PASSWORD_HASHER,
    loginIpLimiter: UNAVAILABLE_RATE_LIMITER,
    backups: UNAVAILABLE_OBJECT_READER,
    reportIpLimiter: UNAVAILABLE_RATE_LIMITER,
    errors: NO_ERROR_COUNTER,
    push: NO_PUSH,
  });
  const document = app.getOpenAPI31Document({ openapi: '3.1.0', info: { ...CONTRACT_INFO } });
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`;
}
