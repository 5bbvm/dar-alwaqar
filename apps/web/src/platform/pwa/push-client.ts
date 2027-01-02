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

/** Registers this phone. An address made with an older key is given up, once, for a new one. */
export async function connect(registration: PushRegistration, api: Api): Promise<PushResult> {
  const { pushManager } = registration;
  for (let again = true; ; again = false) {
    let address = await pushManager.getSubscription();
    if (address === null) {
      const key = await api.request((client, init) => client.GET('/api/push/key', init));
      if (!key.ok) return { kind: 'failed', failure: key.failure };
      address = await pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: key.data.publicKey,
      });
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

/** At sign-out, while the session still lives: the server forgets this phone, and the browser the address. */
export async function forget(registration: PushRegistration, api: Api): Promise<void> {
  const address = await registration.pushManager.getSubscription();
  if (address === null) return;
  await Promise.allSettled([
    api.request<null>((client, init) =>
      client.DELETE('/api/push/subscriptions', { ...init, body: { endpoint: address.endpoint } }),
    ),
    address.unsubscribe(),
  ]);
}
