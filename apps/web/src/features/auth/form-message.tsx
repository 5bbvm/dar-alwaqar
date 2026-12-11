// The form-level message of an auth screen (design V2, V4): an error with its request ID, or the
// throttle notice with its countdown, then «يمكنك المحاولة الآن» once when the wait ends.
import { formatCountdown } from '../../platform/i18n/format.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { RequestReference } from '../../ui/request-reference.tsx';
import type { FormError } from './request-flow.ts';

export function FormMessage({
  error,
  remaining,
  over,
}: {
  readonly error: FormError;
  /** Seconds left of a throttle; the notice disappears when it reaches zero. */
  readonly remaining: number;
  readonly over: boolean;
}) {
  if (error?.kind === 'message') {
    return (
      <InlineAlert tone="error">
        {error.text}
        {error.requestId ? <RequestReference id={error.requestId} /> : null}
      </InlineAlert>
    );
  }
  if (error?.kind === 'throttled' && remaining > 0) {
    return (
      <div className="flex flex-col gap-1">
        <InlineAlert tone="error">{strings.login.throttled}</InlineAlert>
        <span dir="ltr" className="text-center text-lg font-semibold tabular-nums">
          {formatCountdown(remaining)}
        </span>
      </div>
    );
  }
  return over ? <InlineAlert tone="info">{strings.login.throttleOver}</InlineAlert> : null;
}
