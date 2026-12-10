import { describe, expect, it, vi } from 'vitest';
import {
  type Caches,
  cacheable,
  handleAsset,
  handleNavigate,
  precache,
  route,
  runtimeCache,
  shellCache,
  shouldSkipWaiting,
  staleCaches,
} from './routing.ts';

const ORIGIN = 'https://app.example.test';
const at = (path: string, method = 'GET', mode = 'no-cors') => ({
  url: `${ORIGIN}${path}`,
  method,
  mode,
});

describe('route (the routing table)', () => {
  it.each([
    ['a navigation', at('/students', 'GET', 'navigate'), 'navigate'],
    ['the shell navigation', at('/', 'GET', 'navigate'), 'navigate'],
    ['a hashed file', at('/assets/index-abc.js'), 'asset'],
    ['a font', at('/assets/waqar-arabic-400-x.woff2', 'GET', 'cors'), 'asset'],
    ['an API call', at('/api/auth/me', 'GET', 'cors'), 'network'],
    ['the bare /api path', at('/api', 'GET', 'navigate'), 'network'],
    ['an API navigation', at('/api/x', 'GET', 'navigate'), 'network'],
    ['a POST', at('/assets/x.js', 'POST'), 'network'],
    ['a HEAD', at('/assets/x.js', 'HEAD'), 'network'],
    ['the manifest', at('/manifest.webmanifest'), 'network'],
    ['an icon', at('/icons/icon-192.png'), 'network'],
    ['the worker itself', at('/sw.js'), 'network'],
    [
      'another origin',
      { url: 'https://cdn.example.test/assets/x.js', method: 'GET', mode: 'cors' },
      'network',
    ],
    [
      'another origin navigation',
      { url: 'https://other.example.test/', method: 'GET', mode: 'navigate' },
      'network',
    ],
  ] as const)('sends %s to %s', (_, request, expected) => {
    expect(route(request, ORIGIN)).toBe(expected);
  });

  it('treats /apis and /api-docs as app paths, not the API', () => {
    expect(route(at('/apis', 'GET', 'navigate'), ORIGIN)).toBe('navigate');
  });
});

const response = (status: number, type: string, contentType?: string, redirected = false) => ({
  status,
  type,
  redirected,
  headers: new Headers(contentType === undefined ? {} : { 'content-type': contentType }),
});

describe('cacheable (what may be stored)', () => {
  it('keeps a complete same-origin answer', () => {
    expect(cacheable(response(200, 'basic', 'text/javascript'))).toBe(true);
    expect(cacheable(response(200, 'basic', 'font/woff2'))).toBe(true);
    expect(cacheable(response(200, 'basic'))).toBe(true);
  });

  it.each([
    ['a not-found fallback page', response(200, 'basic', 'text/html; charset=utf-8')],
    ['an upper-case HTML type', response(200, 'basic', 'Text/HTML')],
    ['an opaque answer', response(0, 'opaque')],
    ['a CORS answer', response(200, 'cors', 'text/javascript')],
    ['a partial answer', response(206, 'basic', 'font/woff2')],
    ['a redirect', response(301, 'basic')],
    ['a followed redirect', response(200, 'basic', 'text/javascript', true)],
    ['an error', response(404, 'basic', 'text/javascript')],
    ['a server error', response(500, 'basic')],
  ])('refuses %s', (_, candidate) => {
    expect(cacheable(candidate)).toBe(false);
  });
});

describe('staleCaches (activation clean-up)', () => {
  it('removes only this app’s caches of other versions', () => {
    const names = [
      shellCache('v1'),
      runtimeCache('v1'),
      shellCache('v2'),
      runtimeCache('v2'),
      'dar-old-format',
      'someone-else',
    ];
    expect(staleCaches(names, 'v2')).toEqual([
      shellCache('v1'),
      runtimeCache('v1'),
      'dar-old-format',
    ]);
  });
});

/** An in-memory cache store keyed by cache name and URL. */
function memoryCaches(seed: Record<string, Record<string, Response>> = {}) {
  const store = new Map(
    Object.entries(seed).map(([name, entries]) => [name, new Map(Object.entries(entries))]),
  );
  const caches: Caches = {
    match: async (request, options) => {
      const url = typeof request === 'string' ? `${ORIGIN}${request}` : request.url;
      const names = options?.cacheName === undefined ? [...store.keys()] : [options.cacheName];
      for (const name of names) {
        const hit = store.get(name)?.get(url);
        if (hit !== undefined) return hit;
      }
      return undefined;
    },
    put: async (name, request, value) => {
      const cache = store.get(name) ?? new Map<string, Response>();
      cache.set(request.url, value);
      store.set(name, cache);
    },
  };
  return { caches, store };
}

const typed = (body: string, contentType: string, status = 200, redirected = false) => {
  const value = new Response(body, { status, headers: { 'content-type': contentType } });
  Object.defineProperty(value, 'type', { value: 'basic' });
  Object.defineProperty(value, 'redirected', { value: redirected });
  return value;
};

describe('shouldSkipWaiting (the update flow)', () => {
  it('takes over only on this app’s own message', () => {
    expect(shouldSkipWaiting(ORIGIN, 'dar-skip-waiting', ORIGIN)).toBe(true);
    expect(shouldSkipWaiting('https://evil.example.test', 'dar-skip-waiting', ORIGIN)).toBe(false);
    expect(shouldSkipWaiting(ORIGIN, 'skip', ORIGIN)).toBe(false);
    expect(shouldSkipWaiting(ORIGIN, { type: 'dar-skip-waiting' }, ORIGIN)).toBe(false);
  });
});

describe('handleNavigate (network first)', () => {
  const request = new Request(`${ORIGIN}/students`);

  it('answers from the network whenever it answers, errors included', async () => {
    const { caches } = memoryCaches({
      [shellCache('v')]: { [`${ORIGIN}/`]: typed('shell', 'text/html') },
    });
    const server = typed('fresh', 'text/html');
    expect(await handleNavigate(request, 'v', async () => server, caches)).toBe(server);
    const failure = typed('busy', 'text/html', 503);
    expect(await handleNavigate(request, 'v', async () => failure, caches)).toBe(failure);
  });

  it('falls back to this version’s shell only when the network fails', async () => {
    const shell = typed('shell', 'text/html');
    const { caches } = memoryCaches({
      [shellCache('old')]: { [`${ORIGIN}/`]: typed('old shell', 'text/html') },
      [shellCache('v')]: { [`${ORIGIN}/`]: shell },
    });
    const offline = async (): Promise<Response> => {
      throw new TypeError('Failed to fetch');
    };
    expect(await handleNavigate(request, 'v', offline, caches)).toBe(shell);
  });

  it('uses the navigation preload when the browser made one', async () => {
    const { caches } = memoryCaches();
    const preloaded = typed('preloaded', 'text/html');
    const network = vi.fn<(request: Request) => Promise<Response>>();
    expect(await handleNavigate(request, 'v', network, caches, Promise.resolve(preloaded))).toBe(
      preloaded,
    );
    expect(network).not.toHaveBeenCalled();
    const fetched = typed('fetched', 'text/html');
    expect(
      await handleNavigate(request, 'v', async () => fetched, caches, Promise.resolve(undefined)),
    ).toBe(fetched);
  });

  it('falls back to the shell when the preload fails offline', async () => {
    const shell = typed('shell', 'text/html');
    const { caches } = memoryCaches({ [shellCache('v')]: { [`${ORIGIN}/`]: shell } });
    const preload = Promise.reject(new TypeError('Failed to fetch'));
    expect(await handleNavigate(request, 'v', vi.fn(), caches, preload)).toBe(shell);
  });

  it('rethrows the network failure when there is no shell', async () => {
    const { caches } = memoryCaches();
    const failure = new TypeError('Failed to fetch');
    await expect(
      handleNavigate(request, 'v', async () => Promise.reject(failure), caches),
    ).rejects.toBe(failure);
  });
});

describe('handleAsset (cache first)', () => {
  const url = `${ORIGIN}/assets/role-abc.js`;

  it('answers from the shell or the runtime cache without the network', async () => {
    const shellCopy = typed('shell copy', 'text/javascript');
    const runtimeCopy = typed('runtime copy', 'text/javascript');
    const network = vi.fn<(request: Request) => Promise<Response>>();
    const { caches } = memoryCaches({
      [shellCache('v')]: { [`${ORIGIN}/assets/index.js`]: shellCopy },
      [runtimeCache('v')]: { [url]: runtimeCopy },
    });
    expect(await handleAsset(new Request(`${ORIGIN}/assets/index.js`), 'v', network, caches)).toBe(
      shellCopy,
    );
    expect(await handleAsset(new Request(url), 'v', network, caches)).toBe(runtimeCopy);
    expect(network).not.toHaveBeenCalled();
  });

  it('ignores another version’s copies', async () => {
    const fresh = typed('fresh', 'text/javascript');
    const { caches } = memoryCaches({
      [runtimeCache('old')]: { [url]: typed('old', 'text/javascript') },
    });
    expect(await handleAsset(new Request(url), 'v', async () => fresh, caches)).toBe(fresh);
  });

  it('keeps a file fetched on first use in this version’s runtime cache, past the HTTP cache', async () => {
    const { caches, store } = memoryCaches();
    const fetched = typed('chunk', 'text/javascript');
    const network = vi.fn(async (_: Request, __?: RequestInit) => fetched);
    expect(await handleAsset(new Request(url), 'v', network, caches)).toBe(fetched);
    expect(network).toHaveBeenCalledWith(expect.any(Request), { cache: 'no-store' });
    expect(await store.get(runtimeCache('v'))?.get(url)?.text()).toBe('chunk');
    expect(await fetched.text()).toBe('chunk');
  });

  it('never stores the not-found page or an error', async () => {
    const { caches, store } = memoryCaches();
    const fallback = typed('<!doctype html>', 'text/html; charset=utf-8');
    expect(await handleAsset(new Request(url), 'v', async () => fallback, caches)).toBe(fallback);
    const missing = typed('', 'text/plain', 404);
    expect(await handleAsset(new Request(url), 'v', async () => missing, caches)).toBe(missing);
    expect(store.size).toBe(0);
  });

  it('still answers when storing fails', async () => {
    const { caches } = memoryCaches();
    const failing: Caches = { ...caches, put: () => Promise.reject(new Error('quota')) };
    const fetched = typed('chunk', 'text/javascript');
    expect(await handleAsset(new Request(url), 'v', async () => fetched, failing)).toBe(fetched);
  });
});

describe('precache (install)', () => {
  const files: Record<string, Response | (() => Response)> = {};
  const serve = async (path: string): Promise<Response> => {
    const entry = files[path];
    if (entry === undefined) return typed('<!doctype html>', 'text/html');
    return typeof entry === 'function' ? entry() : entry;
  };

  it('fetches past the HTTP cache and stores every file once all are valid', async () => {
    files['/'] = typed('<!doctype html>', 'text/html');
    files['/assets/index.js'] = typed('js', 'text/javascript');
    const modes: string[] = [];
    const stored: string[] = [];
    await precache(
      ['/', '/assets/index.js'],
      async (url, init) => {
        modes.push(init.cache ?? 'default');
        return serve(url);
      },
      async (url) => {
        stored.push(url);
      },
    );
    expect(stored).toEqual(['/', '/assets/index.js']);
    expect(modes).toEqual(['no-cache', 'no-cache']);
  });

  it.each([
    ['a missing file answered by the not-found page', '/assets/gone.js'],
    ['a file answered with an error', '/assets/broken.js'],
  ])('fails the install, storing nothing, on %s', async (_, path) => {
    files['/'] = typed('<!doctype html>', 'text/html');
    files['/assets/broken.js'] = () => typed('', 'text/javascript', 500);
    const store = vi.fn(async () => undefined);
    await expect(precache(['/', path], serve, store)).rejects.toThrow(`precache: ${path}`);
    expect(store).not.toHaveBeenCalled();
  });

  it.each([
    ['an error', () => typed('busy', 'text/html', 503), '503'],
    ['a redirected copy', () => typed('<!doctype html>', 'text/html', 200, true), '200'],
  ])('fails the install when the shell is %s', async (_, answer, status) => {
    files['/'] = answer;
    const store = vi.fn(async () => undefined);
    await expect(precache(['/'], serve, store)).rejects.toThrow(`precache: / answered ${status}`);
    expect(store).not.toHaveBeenCalled();
  });
});
