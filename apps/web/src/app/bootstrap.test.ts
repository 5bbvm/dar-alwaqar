import { describe, expect, it, vi } from 'vitest';
import type { RouterHistory } from '../platform/router/router.ts';
import { createServices, installHost, pushHost, pwaHost, updatingHistory } from './bootstrap.ts';
import type { BrowserWindow } from './browser.ts';

describe('createServices', () => {
  it('wires the services to the page, with the session not yet known', () => {
    const services = createServices(window);
    expect(services.session.get()).toEqual({ status: 'loading' });
    expect(services.history.path()).toBe(window.location.pathname);
    expect(Object.keys(services.layouts).sort()).toEqual(['admin', 'parent', 'student', 'teacher']);
    expect(services.pwa.pending()).toBe(false);
  });

  it('offers a waiting version the next in-app navigation, before the address changes', () => {
    const services = createServices(window);
    const apply = vi.spyOn(services.pwa, 'applyIfPending');
    services.history.push('/somewhere-else');
    expect(apply).toHaveBeenNthCalledWith(1, '/somewhere-else', false);
    expect(services.history.path()).toBe('/somewhere-else');
    services.history.replace('/');
  });
});

describe('updatingHistory (V8, D-101 item 10)', () => {
  const setup = (takesOver: boolean) => {
    let changed: (() => void) | undefined;
    let path = '/';
    const router: RouterHistory = {
      // Like the real router: the pathname only.
      path: () => new URL(path, 'http://app.invalid').pathname,
      push: vi.fn((next: string) => {
        path = next;
        changed?.();
      }),
      replace: vi.fn((next: string) => {
        path = next;
        changed?.();
      }),
      subscribe: (listener) => {
        changed = listener;
        return () => undefined;
      },
    };
    const pwa = { applyIfPending: vi.fn((_?: string) => takesOver) };
    const popstate = (to: string) => {
      path = to;
      changed?.();
    };
    return { router, pwa, history: updatingHistory(router, pwa), popstate };
  };

  it('leaves the address alone when the update takes the navigation over', () => {
    const { router, pwa, history } = setup(true);
    history.push('/results');
    history.replace('/record');
    // A redirect keeps replacing the current entry (review P4 item 1).
    expect(pwa.applyIfPending.mock.calls).toEqual([
      ['/results', false],
      ['/record', true],
    ]);
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });

  it('navigates as usual when there is nothing to apply', () => {
    const { router, history } = setup(false);
    history.push('/results');
    history.replace('/record');
    expect(router.push).toHaveBeenCalledWith('/results');
    expect(router.replace).toHaveBeenCalledWith('/record');
  });

  it('never offers the router a path it refuses or the current one', () => {
    const { router, pwa, history } = setup(true);
    history.push('/');
    history.push('//evil.example');
    expect(pwa.applyIfPending).not.toHaveBeenCalled();
    expect(vi.mocked(router.push).mock.calls).toEqual([['/'], ['//evil.example']]);
  });

  it('keeps a change of the fragment alone in the document', () => {
    const { router, pwa, history } = setup(true);
    history.push('/#notes');
    expect(router.push).toHaveBeenCalledWith('/#notes');
    expect(pwa.applyIfPending).not.toHaveBeenCalled();
  });

  it('applies it after back and forward, whose address already changed', () => {
    const { pwa, popstate } = setup(true);
    popstate('/#top');
    expect(pwa.applyIfPending).not.toHaveBeenCalled();
    popstate('/results');
    expect(pwa.applyIfPending).toHaveBeenCalledWith();
  });
});

describe('pwaHost', () => {
  const fakeWindow = (readyState: string, extra: object = {}) => {
    const listeners: Record<string, () => void> = {};
    const win = {
      navigator: {},
      document: { readyState },
      location: { reload: vi.fn() },
      addEventListener: vi.fn((type: string, listener: () => void) => {
        listeners[type] = listener;
      }),
      ...extra,
    };
    return { win: win as unknown as BrowserWindow, listeners, raw: win };
  };

  it('finds nothing on a browser without the APIs', () => {
    const host = pwaHost(fakeWindow('complete').win);
    expect(host.serviceWorker).toBeUndefined();
    expect(host.trustedTypes).toBeUndefined();
    expect(host.caches).toBeUndefined();
  });

  it('uses the APIs a browser has', () => {
    const serviceWorker = {};
    const trustedTypes = { createPolicy: vi.fn() };
    const caches = {};
    const { win } = fakeWindow('complete', { navigator: { serviceWorker }, trustedTypes, caches });
    const host = pwaHost(win);
    expect(host.serviceWorker).toBe(serviceWorker);
    expect(host.trustedTypes).toBe(trustedTypes);
    expect(host.caches).toBe(caches);
  });

  it('starts at once after load, or waits for it', () => {
    const now = vi.fn();
    pwaHost(fakeWindow('complete').win).afterLoad(now);
    expect(now).toHaveBeenCalledOnce();
    const later = vi.fn();
    const { win, listeners } = fakeWindow('interactive');
    pwaHost(win).afterLoad(later);
    expect(later).not.toHaveBeenCalled();
    listeners['load']?.();
    expect(later).toHaveBeenCalledOnce();
  });

  it('reloads the page, or loads another', () => {
    const location = { reload: vi.fn(), assign: vi.fn(), replace: vi.fn() };
    const { win, raw } = fakeWindow('complete', { location });
    pwaHost(win).reload();
    expect(raw.location.reload).toHaveBeenCalledOnce();
    pwaHost(win).navigate('/results', false);
    expect(location.assign).toHaveBeenCalledWith('/results');
    pwaHost(win).navigate('/', true);
    expect(location.replace).toHaveBeenCalledWith('/');
  });
});

describe('pushHost (T3.2)', () => {
  const Notification = Object.assign(() => undefined, {
    permission: 'default',
    requestPermission: vi.fn(async () => 'granted'),
  });
  const all = { navigator: { serviceWorker: { ready: 'worker' } }, PushManager: {}, Notification };
  const host = (win: object) => pushHost(win as unknown as BrowserWindow);

  it('reads the permission each time, and asks for it', async () => {
    const made = host(all);
    expect(made.permission()).toBe('default');
    Notification.permission = 'granted';
    expect(made.permission()).toBe('granted');
    expect(await made.ask()).toBe('granted');
    expect(made.ready()).toBe('worker');
  });

  it.each(['navigator', 'PushManager', 'Notification'])('has no push without %s', (missing) => {
    const win: Record<string, unknown> = { ...all, navigator: all.navigator };
    if (missing === 'navigator') win['navigator'] = {};
    else delete win[missing];
    expect(host(win).permission()).toBeUndefined();
  });
});

describe('installHost', () => {
  const win = (extra: object = {}, standalone = false) => {
    const listeners: Record<string, (event: unknown) => void> = {};
    const raw = {
      navigator: { userAgent: 'UA', maxTouchPoints: 5 },
      matchMedia: vi.fn(() => ({ matches: standalone })),
      addEventListener: vi.fn((type: string, listener: (event: unknown) => void) => {
        listeners[type] = listener;
      }),
      localStorage: { getItem: vi.fn(() => '1'), setItem: vi.fn() },
      ...extra,
    };
    return { host: installHost(raw as unknown as BrowserWindow), raw, listeners };
  };

  it('reads the browser facts', () => {
    const { host, raw } = win();
    expect(host).toMatchObject({ userAgent: 'UA', maxTouchPoints: 5, standalone: false });
    expect(raw.matchMedia).toHaveBeenCalledWith('(display-mode: standalone)');
  });

  it('knows the installed app, on Android and on iOS', () => {
    expect(win({}, true).host.standalone).toBe(true);
    expect(
      win({ navigator: { userAgent: 'UA', maxTouchPoints: 5, standalone: true } }).host.standalone,
    ).toBe(true);
  });

  it('passes on the install events', () => {
    const { host, listeners } = win();
    const prompt = vi.fn();
    const installed = vi.fn();
    host.onPrompt(prompt);
    host.onInstalled(installed);
    const event = { preventDefault: vi.fn() };
    listeners['beforeinstallprompt']?.(event);
    listeners['appinstalled']?.(undefined);
    expect(prompt).toHaveBeenCalledWith(event);
    expect(installed).toHaveBeenCalledOnce();
  });

  it('reads and writes the dismissal, and copes without storage', () => {
    const { host, raw } = win();
    expect(host.read('k')).toBe('1');
    host.write('k', 'v');
    expect(raw.localStorage.setItem).toHaveBeenCalledWith('k', 'v');
    const raw2 = { navigator: {}, matchMedia: () => ({ matches: false }) };
    Object.defineProperty(raw2, 'localStorage', {
      get: () => {
        throw new Error('SecurityError');
      },
    });
    const blocked = installHost(raw2 as unknown as BrowserWindow);
    expect(blocked.read('k')).toBeNull();
    expect(() => blocked.write('k', 'v')).not.toThrow();
  });
});
