// The page's side of the service worker (T0.7 plan P3.3, R6, V8): registers it through the one
// Trusted Types policy, reports a waiting new version, lets it take over at the next in-app
// navigation, and removes the cached role code at sign-out. Every browser object is injected, so
// each path is tested, including browsers without service workers or Trusted Types.
import { isAppPath } from '../router/router.ts';
import { RUNTIME_CACHE_PREFIX, SKIP_WAITING, SW_URL } from './constants.ts';

/** The one Trusted Types policy the CSP allows (`trusted-types dar-sw`). */
export const POLICY_NAME = 'dar-sw';
/** Sign-out never waits longer than this for the cache clean-up. */
export const FORGET_TIMEOUT_MS = 1000;
/** A navigation waits at most this long for the new version to take over, then loads anyway. */
export const APPLY_TIMEOUT_MS = 3000;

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
  /** Loads `path` as a new document, as a new history entry or in place of the current one. */
  readonly navigate: (path: string, replace: boolean) => void;
}

export interface PwaUpdates {
  /** True once a new version is installed and waiting. */
  readonly pending: () => boolean;
  readonly subscribe: (listener: () => void) => () => void;
  /**
   * At an in-app navigation, when a new version is pending: asks it to take over, then loads
   * `path` as a new document (or reloads, for back and forward, whose address already changed).
   * Returns true when it took the navigation over, so the router must not change the address:
   * nothing then loads while the old worker hands over (D-101 item 10).
   */
  readonly applyIfPending: (path?: string, replace?: boolean) => boolean;
  /**
   * Keeps this document until the returned release is called: a page holding something that exists
   * nowhere else (a login slip not yet printed, T1.3a). The update waits for a later navigation.
   */
  readonly hold: () => () => void;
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
  /** The new version already controls this page: another tab applied it, or it took over late. */
  let changed = false;
  let left = false;
  const holds = new Set<symbol>();
  /** Where the navigation that applies the update goes; undefined reloads the current address. */
  let target: string | undefined;
  let replacing = false;
  const setPending = (): void => {
    if (pending) return;
    pending = true;
    for (const listener of listeners) listener();
  };
  /** Leaves this document once, for the navigation's target. */
  const leave = (): void => {
    if (left) return;
    left = true;
    if (target === undefined) host.reload();
    else host.navigate(target, replacing);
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
  if (container?.controller) {
    // Watched from the start, so another tab's takeover is never missed. Asked for by this page:
    // go. Otherwise (another tab, or after the time limit) never reload outside a navigation: the
    // next in-app navigation loads a new document instead.
    container.addEventListener('controllerchange', () => {
      if (applying) leave();
      else {
        changed = true;
        setPending();
      }
    });
  }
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
    applyIfPending: (path, replace = false) => {
      if (!pending || container === undefined || holds.size > 0) return false;
      if (path !== undefined && !isAppPath(path)) return false;
      if (left) return true;
      // A later navigation while the handover runs: its target wins.
      target = path;
      replacing = replace;
      if (applying) return true;
      if (changed) {
        leave();
        return true;
      }
      const waiting = registration?.waiting;
      if (waiting == null) return false;
      applying = true;
      waiting.postMessage(SKIP_WAITING);
      // Chrome can hold the new version back while the old worker is busy; the user's navigation
      // never waits on that for long.
      setTimeout(leave, APPLY_TIMEOUT_MS);
      return true;
    },
    hold: () => {
      const mine = Symbol('hold');
      holds.add(mine);
      return () => void holds.delete(mine);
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
