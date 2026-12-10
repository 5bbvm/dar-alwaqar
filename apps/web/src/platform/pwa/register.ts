// The page's side of the service worker (T0.7 plan P3.3, R6, V8): registers it through the one
// Trusted Types policy, reports a waiting new version, lets it take over at the next in-app
// navigation, and removes the cached role code at sign-out. Every browser object is injected, so
// each path is tested, including browsers without service workers or Trusted Types.
import { RUNTIME_CACHE_PREFIX, SKIP_WAITING, SW_URL } from './constants.ts';

/** The one Trusted Types policy the CSP allows (`trusted-types dar-sw`). */
export const POLICY_NAME = 'dar-sw';
/** Sign-out never waits longer than this for the cache clean-up. */
export const FORGET_TIMEOUT_MS = 1000;

export interface TrustedTypesLike {
  readonly createPolicy: (
    name: string,
    rules: { createScriptURL: (input: string) => string },
  ) => { createScriptURL: (input: string) => unknown };
}

type Registration = Pick<ServiceWorkerRegistration, 'waiting' | 'installing' | 'addEventListener'>;

export interface PwaHost {
  readonly serviceWorker:
    | Pick<ServiceWorkerContainer, 'register' | 'controller' | 'addEventListener'>
    | undefined;
  readonly trustedTypes: TrustedTypesLike | undefined;
  readonly caches: Pick<CacheStorage, 'keys' | 'delete'> | undefined;
  /** Runs `start` once the page has loaded, so registering never competes with the first load. */
  readonly afterLoad: (start: () => void) => void;
  readonly reload: () => void;
}

export interface PwaUpdates {
  /** True once a new version is installed and waiting. */
  readonly pending: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /** At an in-app navigation: lets a waiting version take over, then reloads into it. */
  readonly applyIfPending: () => void;
  /** Removes the role code cached on this device (shared-phone hygiene); never rejects. */
  readonly forgetRoleChunks: () => Promise<void>;
}

const policies = new WeakMap<TrustedTypesLike, (input: string) => unknown>();

/**
 * The script URL for registration. The policy accepts only the literal worker address and is
 * created once per page (the CSP has no 'allow-duplicates', so a second creation would throw).
 * Without Trusted Types (Firefox, older Safari) the plain string is the URL.
 */
export function workerScriptUrl(trustedTypes: TrustedTypesLike | undefined): unknown {
  if (trustedTypes === undefined) return SW_URL;
  let create = policies.get(trustedTypes);
  if (create === undefined) {
    const policy = trustedTypes.createPolicy(POLICY_NAME, {
      createScriptURL: (input) => {
        if (input !== SW_URL) throw new TypeError(`${POLICY_NAME} refuses ${input}`);
        return input;
      },
    });
    create = (input) => policy.createScriptURL(input);
    policies.set(trustedTypes, create);
  }
  return create(SW_URL);
}

export function startPwa(host: PwaHost): PwaUpdates {
  const listeners = new Set<() => void>();
  let registration: Registration | undefined;
  let pending = false;
  let applying = false;
  const setPending = (): void => {
    if (pending) return;
    pending = true;
    for (const listener of listeners) listener();
  };
  // A new worker waiting while another controls the page is an update; with no controller it is
  // the first install, which needs no notice.
  const watch = (found: Registration): void => {
    registration = found;
    const container = host.serviceWorker;
    if (found.waiting !== null && container?.controller) setPending();
    found.addEventListener('updatefound', () => {
      const installing = found.installing;
      installing?.addEventListener('statechange', () => {
        if (installing.state === 'installed' && container?.controller) setPending();
      });
    });
  };

  const container = host.serviceWorker;
  if (container !== undefined) {
    host.afterLoad(() => {
      try {
        const url = workerScriptUrl(host.trustedTypes) as string;
        container
          .register(url, { scope: '/', updateViaCache: 'none' })
          .then(watch)
          .catch(() => undefined); // the app works without its worker; reporting comes in T0.8
      } catch {
        // A policy refusal or a missing API leaves the app without a worker, never broken.
      }
    });
  }

  return {
    pending: () => pending,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    applyIfPending: () => {
      const waiting = registration?.waiting;
      if (!pending || applying || container === undefined || waiting == null) return;
      applying = true;
      // Only a change this page asked for reloads it.
      container.addEventListener('controllerchange', () => host.reload(), { once: true });
      waiting.postMessage(SKIP_WAITING);
    },
    forgetRoleChunks: async () => {
      const caches = host.caches;
      if (caches === undefined) return;
      const clean = caches
        .keys()
        .then((names) =>
          Promise.all(
            names
              .filter((name) => name.startsWith(RUNTIME_CACHE_PREFIX))
              .map((name) => caches.delete(name)),
          ),
        )
        .then(() => undefined);
      const timeout = new Promise<void>((resolve) => setTimeout(resolve, FORGET_TIMEOUT_MS));
      await Promise.race([clean, timeout]).catch(() => undefined);
    },
  };
}
