// Notifications on this phone (T3.2, D-144), the part that every role loads: whether the browser allows them, and
// when the phone is registered and forgotten. The work itself is a chunk of its own.
import type { Api } from '../api/client.ts';
import { loadChunk } from './chunk.ts';
import type { PushRegistration, PushResult } from './push-client.ts';

/** Sign-out never waits longer than this for the phone to be forgotten. */
export const PUSH_FORGET_TIMEOUT_MS = 2_000;
/** The worker of a first visit needs a moment to start; a browser that refuses it never says so. */
export const WORKER_TIMEOUT_MS = 10_000;

export interface PushHost {
  /** Undefined where the browser has no push, such as an iPhone before the app is on its home screen. */
  readonly permission: () => NotificationPermission | undefined;
  readonly ask: () => Promise<NotificationPermission>;
  /** Settles when the service worker runs. */
  readonly ready: () => Promise<PushRegistration>;
}

export interface Push extends Pick<PushHost, 'permission' | 'ask'> {
  /** After the permission was given: this phone gets the pushes of whoever is signed in. */
  readonly connect: () => Promise<PushResult>;
  /** At every start and after a new password: quietly registers again, if the phone allows it. */
  readonly refresh: () => void;
  /** Before sign-out; never rejects. */
  readonly forget: () => Promise<void>;
}

const limit = <T>(work: Promise<T>, ms: number): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('push: too slow')), ms);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

export function createPush(
  host: PushHost,
  api: Api,
  load = () => loadChunk(() => import('./push-client.ts')),
): Push {
  let last: Promise<unknown> = Promise.resolve();
  /** Counts the sign-outs: a registration that began before one may not go on after it. */
  let round = 0;
  const connect = (): Promise<PushResult> => {
    const mine = round;
    // One after the other, so that two never renew the address under each other's hands.
    const next = last.then(async () => {
      // The worker first: it starts after the page has loaded, so nothing here slows the first load.
      const worker = await limit(host.ready(), WORKER_TIMEOUT_MS);
      return (await load()).connect(worker, api, () => round === mine);
    });
    last = next.catch(() => undefined);
    return next;
  };
  /** Waits for nothing: a slow registration may not keep the last person's address alive. */
  const leave = async (): Promise<void> => {
    const address = await (await host.ready()).pushManager.getSubscription();
    if (address === null) return;
    const body = { endpoint: address.endpoint };
    await Promise.allSettled([
      // Without the browser's address, a push that the server still sends ends there and deletes the phone.
      address.unsubscribe(),
      api.request<null>((client, init) =>
        client.DELETE('/api/push/subscriptions', { ...init, body }),
      ),
    ]);
  };
  const allowed = () => host.permission() === 'granted';
  return {
    permission: host.permission,
    ask: host.ask,
    connect,
    refresh: () => {
      if (allowed()) void connect().catch(() => undefined);
    },
    forget: async () => {
      round += 1;
      if (allowed()) await limit(leave(), PUSH_FORGET_TIMEOUT_MS).catch(() => undefined);
    },
  };
}
