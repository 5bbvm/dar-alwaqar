import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { payloadTooLarge } from './errors.ts';
import type { AppEnv } from './types.ts';

/** The API-wide request body ceiling (100 KB, 1 KB = 1000 bytes). Routes may only lower it. */
export const API_BODY_LIMIT_BYTES = 100_000;

export const apiBodyLimit: MiddlewareHandler<AppEnv> = bodyLimit({
  maxSize: API_BODY_LIMIT_BYTES,
  onError: payloadTooLarge,
});
