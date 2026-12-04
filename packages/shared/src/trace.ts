// Correlation across units of work (D-060). The shape is final: HTTP requests, queue messages, cron
// runs and maintenance runs all carry it, and it propagates through the outbox, logs and Sentry.

export const TRACE_ORIGINS = ['http', 'queue', 'cron', 'maintenance'] as const;
export type TraceOrigin = (typeof TRACE_ORIGINS)[number];

export interface TraceContext {
  /** This unit of work. */
  readonly requestId: string;
  /** The `requestId` of the unit of work that started the chain. */
  readonly correlationId: string;
  /** The `requestId` of the unit of work that directly caused this one; `null` at a chain's start. */
  readonly causationId: string | null;
  readonly origin: TraceOrigin;
}

/** A trace ID: 32 lowercase hex characters (128 bits), never all zeros (W3C trace-id compatible). */
const TRACE_ID = /^(?!0{32})[0-9a-f]{32}$/;

export function isTraceId(value: string): boolean {
  return TRACE_ID.test(value);
}

/** Formats 16 random bytes as a trace ID. Returns `undefined` for the wrong length or all zeros. */
export function traceIdFromBytes(bytes: Uint8Array): string | undefined {
  if (bytes.length !== 16) return undefined;
  const id = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  return isTraceId(id) ? id : undefined;
}

/** Starts a chain: an HTTP request, a cron run or a maintenance run. */
export function startTrace(origin: TraceOrigin, requestId: string): TraceContext {
  return { requestId, correlationId: requestId, causationId: null, origin };
}

/** Continues a chain from the stored IDs of its cause (an outbox row or a queue message). */
export function continueTrace(
  cause: { readonly correlationId: string; readonly causationId: string },
  origin: TraceOrigin,
  requestId: string,
): TraceContext {
  return {
    requestId,
    correlationId: cause.correlationId,
    causationId: cause.causationId,
    origin,
  };
}
