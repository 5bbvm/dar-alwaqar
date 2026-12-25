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
    case 'service_unavailable':
      return { kind: 'message', text: strings.errors.closed };
    default:
      return { kind: 'message', text: strings.errors.unexpected, requestId: failure.requestId };
  }
}

/** Seconds a 429 asks the user to wait. */
export const throttleSeconds = (failure: ApiFailure): number =>
  (failure.kind === 'problem' ? failure.retryAfterSeconds : undefined) ?? DEFAULT_RETRY_SECONDS;

/**
 * A countdown to a deadline. `over` turns true once when it reaches zero, so the end can be
 * announced once (design V2); starting a new countdown or `reset` clears it. The time left is read
 * from the clock on every tick and when the page becomes visible again, never counted down, so a
 * hidden tab's throttled timers cannot make it drift (T0.7b: waits of up to an hour).
 *
 * `resume` continues a deadline another screen started (T0.7b: one throttle for the app code and
 * the recovery code, design 4.1 B4); `start` returns its deadline so the owner can keep it.
 */
export function useCountdown(now: () => number = Date.now, resume: number | null = null) {
  const [deadline, setDeadline] = useState<number | null>(() =>
    resume !== null && resume > now() ? resume : null,
  );
  const [remaining, setRemaining] = useState(() =>
    resume !== null && resume > now() ? Math.ceil((resume - now()) / 1000) : 0,
  );
  const [over, setOver] = useState(false);
  useEffect(() => {
    if (deadline === null) return;
    const update = (): void => {
      const left = Math.max(0, Math.ceil((deadline - now()) / 1000));
      setRemaining(left);
      if (left === 0) {
        setDeadline(null);
        setOver(true);
      }
    };
    const timer = setInterval(update, 1000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, [deadline, now]);
  return {
    remaining,
    over,
    start: (seconds: number): number => {
      const whole = Math.max(1, Math.ceil(seconds));
      const until = now() + whole * 1000;
      setOver(false);
      setRemaining(whole);
      setDeadline(until);
      return until;
    },
    reset: () => setOver(false),
  };
}
