// The phone's push address (T3.2, D-144), loaded only where it is needed: the browser makes it for the center's
// public key, and the server keeps it for whoever is signed in.
import type { Api, ApiFailure } from '../api/client.ts';

/** The browser's push objects that are used. */
export type PushRegistration = { readonly pushManager: PushManager };

export type PushResult =
  | { readonly kind: 'on' }
  /** The browser has a push service that the center does not send to (Edge on Windows). */
  | { readonly kind: 'unsupported' }
  | { readonly kind: 'failed'; readonly failure: ApiFailure };

const base64url = (key: ArrayBuffer | null): string =>
  btoa(String.fromCharCode(...new Uint8Array(key ?? new ArrayBuffer(0))))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '');

/**
 * Registers this phone. An address made with an older key is given up, once, for a new one. `current` turns false at a
 * sign-out: from then on nothing is made or sent any more.
 */
export async function connect(
  registration: PushRegistration,
  api: Api,
  current: () => boolean,
): Promise<PushResult> {
  const { pushManager } = registration;
  for (let again = true; ; again = false) {
    let address = await pushManager.getSubscription();
    if (!current()) throw new Error('push: signed out');
    if (address === null) {
      const key = await api.request((client, init) => client.GET('/api/push/key', init));
      if (!key.ok) return { kind: 'failed', failure: key.failure };
      if (!current()) throw new Error('push: signed out');
      address = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key.data.publicKey,
      });
      if (!current()) {
        await address.unsubscribe();
        throw new Error('push: signed out');
      }
    }
    const body = {
      endpoint: address.endpoint,
      publicKey: base64url(address.options.applicationServerKey),
    };
    const result = await api.request<null>((client, init) =>
      client.POST('/api/push/subscriptions', { ...init, body }),
    );
    if (result.ok) return { kind: 'on' };
    const { failure } = result;
    const status = failure.kind === 'problem' ? failure.status : 0;
    // Nobody would send to this address.
    if (status === 409 || status === 422) await address.unsubscribe();
    if (status === 422) return { kind: 'unsupported' };
    if (status !== 409 || !again) return { kind: 'failed', failure };
  }
}
