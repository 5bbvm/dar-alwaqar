// The service worker's decisions (T0.7 plan P3.3, S13): which requests it answers and how, what
// it caches, and which caches a new version removes. Pure apart from the injected cache and fetch,
// so every rule is tested; sw.ts only wires these to the worker's events.
import {
  CACHE_PREFIX,
  RUNTIME_CACHE_PREFIX,
  SHELL_CACHE_PREFIX,
} from '../platform/pwa/constants.ts';

/** The shell's address. `/index.html` is never used, so there is one cached copy (S13). */
export const SHELL_PATH = '/';

export type Route = 'navigate' | 'asset' | 'network';

/** The parts of a request the routing reads. */
export interface RequestInfo {
  readonly method: string;
  readonly url: string;
  readonly mode: string;
}

/**
 * How a request is answered. `network` means the worker does not answer it at all: the browser
 * fetches it as if there were no worker. The API, other origins and anything but GET always go
 * there, so nothing personal or state-changing ever passes through a cache.
 */
export function route(request: RequestInfo, origin: string): Route {
  if (request.method !== 'GET') return 'network';
  const url = new URL(request.url);
  if (url.origin !== origin) return 'network';
  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) return 'network';
  if (request.mode === 'navigate') return 'navigate';
  if (url.pathname.startsWith('/assets/')) return 'asset';
  return 'network';
}

/** The parts of a response the caching rule reads. */
export interface ResponseInfo {
  readonly status: number;
  readonly type: string;
  readonly headers: { get(name: string): string | null };
}

/**
 * Only a complete same-origin answer is kept: status 200 and type `basic` (never opaque, never a
 * redirect, never a partial response). An asset answered with HTML is the app's not-found
 * fallback for a file that does not exist, and caching it would serve a page as a script.
 */
export function cacheable(response: ResponseInfo): boolean {
  if (response.status !== 200 || response.type !== 'basic') return false;
  const type = response.headers.get('content-type') ?? '';
  return !type.toLowerCase().startsWith('text/html');
}

export const shellCache = (version: string): string => `${SHELL_CACHE_PREFIX}${version}`;
export const runtimeCache = (version: string): string => `${RUNTIME_CACHE_PREFIX}${version}`;

/** The app's caches that belong to another version; caches the app did not make are left alone. */
export function staleCaches(names: readonly string[], version: string): string[] {
  const current = new Set([shellCache(version), runtimeCache(version)]);
  return names.filter((name) => name.startsWith(CACHE_PREFIX) && !current.has(name));
}

/** The cache operations the handlers use (CacheStorage, narrowed so tests can fake it). */
export interface Caches {
  readonly match: (
    request: Request | string,
    options?: { cacheName?: string },
  ) => Promise<Response | undefined>;
  readonly put: (cacheName: string, request: Request, response: Response) => Promise<void>;
}

export type Fetch = (request: Request) => Promise<Response>;

/**
 * Navigations: the network first, always, so a page is never older than the server's. The cached
 * shell is the answer only when the network fails outright (offline), and it holds no data: the
 * app then shows its offline error. An HTTP error from the server is passed on unchanged.
 */
export async function handleNavigate(
  request: Request,
  version: string,
  fetchFn: Fetch,
  caches: Caches,
): Promise<Response> {
  try {
    return await fetchFn(request);
  } catch (error) {
    const shell = await caches.match(SHELL_PATH, { cacheName: shellCache(version) });
    if (shell !== undefined) return shell;
    throw error;
  }
}

/**
 * Hashed files never change under one name, so a cached copy is always right: cache first. A file
 * fetched on first use (a role chunk) is kept in this version's runtime cache, so only a device
 * that used a role keeps that role's code (V8). A failed put never fails the request.
 */
export async function handleAsset(
  request: Request,
  version: string,
  fetchFn: Fetch,
  caches: Caches,
): Promise<Response> {
  const cached =
    (await caches.match(request, { cacheName: shellCache(version) })) ??
    (await caches.match(request, { cacheName: runtimeCache(version) }));
  if (cached !== undefined) return cached;
  const response = await fetchFn(request);
  if (cacheable(response)) {
    await caches.put(runtimeCache(version), request, response.clone()).catch(() => undefined);
  }
  return response;
}

/**
 * Install: every shell file is fetched and checked before anything is stored, so a version with a
 * missing or wrong file never installs (the browser keeps the old one) and never caches a page as
 * a script.
 */
export async function precache(
  urls: readonly string[],
  fetchFn: (url: string, init: RequestInit) => Promise<Response>,
  store: (url: string, response: Response) => Promise<void>,
): Promise<void> {
  const responses = await Promise.all(
    urls.map(async (url) => {
      // The HTTP cache is bypassed: a stale copy must never become the offline shell.
      const response = await fetchFn(url, { cache: 'no-cache' });
      if (!cacheable(response) && !(url === SHELL_PATH && isShell(response))) {
        throw new Error(`precache: ${url} answered ${response.status}`);
      }
      return [url, response] as const;
    }),
  );
  for (const [url, response] of responses) await store(url, response);
}

/** The shell itself is HTML: it is accepted as such, but only as a complete same-origin 200. */
function isShell(response: ResponseInfo): boolean {
  return response.status === 200 && response.type === 'basic';
}
