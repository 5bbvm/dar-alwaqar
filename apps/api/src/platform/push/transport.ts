// Sends one push (T3.2, RFC 8030). It has no content: the phone shows a fixed text, and nothing about a child passes
// through a push service. The address is a secret: it is never logged and never in an error.
import { pushEndpoint } from './endpoint.ts';
import { createVapid, type Vapid } from './vapid.ts';

/** How long a push service keeps it for a phone that is off. */
export const PUSH_TTL_SECONDS = 12 * 60 * 60;
export const PUSH_TIMEOUT_MS = 10_000;

export type PushOutcome =
  | { readonly kind: 'sent' }
  /** The phone is gone for good. */
  | { readonly kind: 'gone' }
  /** `status` is null when no answer came. `retryAfterMs`: what the service asked for. */
  | {
      readonly kind: 'failed';
      readonly status: number | null;
      readonly retryAfterMs: number | null;
    };

export interface PushTransport {
  readonly identity: () => Promise<Pick<Vapid, 'publicKey' | 'keyId'>>;
  readonly send: (endpoint: string, now: number) => Promise<PushOutcome>;
}

/** `Retry-After`: seconds, or a date. Null when it says nothing usable. */
export function retryAfterMs(value: string | null, now: number): number | null {
  if (value === null) return null;
  const at = /^\d{1,9}$/.test(value) ? now + Number(value) * 1_000 : Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - now);
}

export function createPushTransport(
  { privateKey, subject }: { readonly privateKey: string; readonly subject: string },
  request: typeof fetch = (input, init) => fetch(input, init),
): PushTransport {
  // Made on the first use: nothing may be computed while the Worker loads (D-111).
  let made: Promise<Vapid> | undefined;
  const vapid = (): Promise<Vapid> => {
    made ??= createVapid(privateKey, subject);
    return made;
  };
  return {
    identity: vapid,
    async send(endpoint, now) {
      const url = pushEndpoint(endpoint);
      if (url === null) return { kind: 'gone' };
      const authorization = await (await vapid()).authorization(url.origin, now);
      let response: Response;
      try {
        response = await request(url.href, {
          method: 'POST',
          headers: {
            Authorization: authorization,
            TTL: String(PUSH_TTL_SECONDS),
            Urgency: 'high',
            'Content-Length': '0',
          },
          // An answer that points elsewhere is a failure: the server calls listed hosts only.
          redirect: 'manual',
          signal: AbortSignal.timeout(PUSH_TIMEOUT_MS),
        });
      } catch {
        return { kind: 'failed', status: null, retryAfterMs: null };
      }
      // What it says is never read.
      await response.body?.cancel().catch(() => undefined);
      const { ok, status, headers } = response;
      if (ok) return { kind: 'sent' };
      if (status === 404 || status === 410) return { kind: 'gone' };
      return {
        kind: 'failed',
        status,
        retryAfterMs: retryAfterMs(headers.get('retry-after'), now),
      };
    },
  };
}

/** For tests and the contract build: it reaches no push service. Every phone takes what it is sent. */
export const NO_PUSH: PushTransport = {
  identity: async () => ({ publicKey: 'synthetic', keyId: 'synthetic' }),
  send: async () => ({ kind: 'sent' }),
};
