// The service worker (T0.7 plan P3.3): wires the worker's events to routing.ts, which holds every
// decision and is tested. Built on its own by vite.sw.config.ts, which injects the two constants.
import { SKIP_WAITING } from '../platform/pwa/constants.ts';
import {
  type Caches,
  handleAsset,
  handleNavigate,
  precache,
  route,
  shellCache,
  staleCaches,
} from './routing.ts';

/** The shell files of this build, from the Vite manifest (never a role chunk). */
declare const __SW_PRECACHE__: readonly string[];
/** A hash of this build's shell, so the worker changes exactly when a deploy changes the app. */
declare const __SW_VERSION__: string;

declare const self: ServiceWorkerGlobalScope;

const VERSION = __SW_VERSION__;

const cacheApi: Caches = {
  match: (request, options) => caches.match(request, options),
  put: async (name, request, response) => {
    await (await caches.open(name)).put(request, response);
  },
};
const network = (request: Request): Promise<Response> => fetch(request);

self.addEventListener('install', (event) => {
  // No skipWaiting here: a new version waits until the page asks (V8).
  event.waitUntil(
    caches
      .open(shellCache(VERSION))
      .then((cache) =>
        precache(__SW_PRECACHE__, fetch, (url, response) => cache.put(url, response)),
      ),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) => Promise.all(staleCaches(names, VERSION).map((name) => caches.delete(name)))),
  );
});

self.addEventListener('message', (event) => {
  if (event.origin === self.location.origin && event.data === SKIP_WAITING) {
    void self.skipWaiting();
  }
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  switch (route(request, self.location.origin)) {
    case 'navigate':
      event.respondWith(handleNavigate(request, VERSION, network, cacheApi));
      return;
    case 'asset':
      event.respondWith(handleAsset(request, VERSION, network, cacheApi));
      return;
    case 'network':
      return;
  }
});
