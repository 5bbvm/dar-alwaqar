// The push contract and its rules (T3.2, D-143). Nothing ever returns an address: it goes in, and is called.
import { z } from '@hono/zod-openapi';

/** A person's phones. The one whose app was opened longest ago goes. */
export const MAX_PHONES = 5;

/** A push that could not be sent for this long is given up: the inbox has the notice anyway. */
export const EXPIRES_AFTER_MS = 12 * 60 * 60_000;

const MINUTE = 60_000;
const BACKOFF_MS = [5 * MINUTE, 10 * MINUTE, 20 * MINUTE, 40 * MINUTE, 60 * MINUTE] as const;
const LONGEST_MS = 60 * MINUTE;

/** When a phone is tried again. `failures` counts this one too. A push service may ask for longer. */
export function pauseAfter(failures: number, retryAfterMs: number | null): number {
  const own = BACKOFF_MS[failures - 1] ?? LONGEST_MS;
  return Math.min(EXPIRES_AFTER_MS, Math.max(own, retryAfterMs ?? 0));
}

export const PushKeySchema = z
  .object({
    /** What the browser ties its address to. */
    publicKey: z.string(),
  })
  .openapi('PushKey');

/** The address the browser gave. The service takes only Apple's, Google's and Mozilla's. */
const endpoint = z.string().min(1).max(1_024);

export const ForgetPhoneRequestSchema = z.strictObject({ endpoint }).openapi('ForgetPhoneRequest');

export const PushSubscriptionRequestSchema = z
  .strictObject({
    endpoint,
    /** The key the browser tied it to. 409 when it is not the current one: the app then asks for a new address. */
    publicKey: z.string().min(1).max(128),
  })
  .openapi('PushSubscriptionRequest');
