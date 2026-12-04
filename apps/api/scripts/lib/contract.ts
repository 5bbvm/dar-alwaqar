// The API contract (D-059): generated from the route definitions, never written by hand.
import { createApp } from '../../src/app.ts';
import { UNAVAILABLE_DATABASE } from '../../src/platform/db/unavailable.ts';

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
  const app = createApp({ environment: 'production' }, { db: UNAVAILABLE_DATABASE });
  const document = app.getOpenAPI31Document({ openapi: '3.1.0', info: { ...CONTRACT_INFO } });
  return `${JSON.stringify(sortKeys(document), null, 2)}\n`;
}
