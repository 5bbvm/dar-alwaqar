// What the auth screens share when they call the API (T0.7 design V2): one silent retry after a
// 503, the throttle countdown after a 429, and the generic failure messages.
import { useEffect, useState } from 'react';
import type { ApiFailure, ApiResult } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';

/** Used when a 429 or 503 arrives without a usable Retry-After. */
export const DEFAULT_RETRY_SECONDS = 60;
/** The one silent retry after a 503 waits at most this long (design V2). */
export const MAX_SILENT_WAIT_SECONDS = 10;

export type Wait = (seconds: number) => Promise<void>;

export const sleep: Wait = (seconds) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, seconds * 1000);
  });

/** Sends once; after a 503 waits Retry-After (at most 10 s) and sends once more (design V2). */
export async function withSilentRetry<T>(
  send: () => Promise<ApiResult<T>>,
  wait: Wait,
): Promise<ApiResult<T>> {
  const first = await send();
  if (first.ok || first.failure.kind !== 'problem' || first.failure.code !== 'service_busy') {
    return first;
  }
  await wait(Math.min(first.failure.retryAfterSeconds ?? 1, MAX_SILENT_WAIT_SECONDS));
  return send();
}

/** A form-level message: text with an optional request ID, or the throttle countdown. */
export type FormError =
  | { readonly kind: 'message'; readonly text: string; readonly requestId?: string | undefined }
  | { readonly kind: 'throttled' }
  | null;

/**
 * The generic answer to a failure no screen handles itself: offline, busy, throttled (the caller
 * starts the countdown), or unexpected with the request ID.
 */
export function genericFailure(failure: ApiFailure): FormError {
  if (failure.kind === 'network') return { kind: 'message', text: strings.errors.offline };
  switch (failure.code) {
    case 'too_many_attempts':
      return { kind: 'throttled' };
    case 'service_busy':
      return { kind: 'message', text: strings.errors.busy };
    default:
      return { kind: 'message', text: strings.errors.unexpected, requestId: failure.requestId };
  }
}

/** Seconds a 429 asks the user to wait. */
export const throttleSeconds = (failure: ApiFailure): number =>
  (failure.kind === 'problem' ? failure.retryAfterSeconds : undefined) ?? DEFAULT_RETRY_SECONDS;

/**
 * A one-second countdown. `over` turns true once when a countdown reaches zero, so the end can be
 * announced once (design V2); starting a new countdown or `reset` clears it.
 */
export function useCountdown() {
  const [remaining, setRemaining] = useState(0);
  const [over, setOver] = useState(false);
  const counting = remaining > 0;
  // The interval runs while a countdown is shown; it restarts only when one starts or ends.
  useEffect(() => {
    if (!counting) return;
    const timer = setInterval(() => {
      setRemaining((value) => {
        if (value <= 1) {
          setOver(true);
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [counting]);
  return {
    remaining,
    over,
    start: (seconds: number) => {
      setOver(false);
      setRemaining(Math.max(1, Math.ceil(seconds)));
    },
    reset: () => setOver(false),
  };
}
