import { describe, expect, it, vi } from 'vitest';
import type { RouterHistory } from '../platform/router/router.ts';
import { createServices, installHost, pwaHost, updatingHistory } from './bootstrap.ts';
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
    expect(apply).toHaveBeenNthCalledWith(1, '/somewhere-else');
    expect(services.history.path()).toBe('/somewhere-else');
    services.history.replace('/');
  });
});

describe('updatingHistory (V8, D-101 item 10)', () => {
  const setup = (takesOver: boolean) => {
    let changed: (() => void) | undefined;
    let path = '/';
    const router: RouterHistory = {
      path: () => path,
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
    return { router, pwa, history: updatingHistory(router, pwa), popstate: () => changed?.() };
  };

  it('leaves the address alone when the update takes the navigation over', () => {
    const { router, pwa, history } = setup(true);
    history.push('/results');
    history.replace('/record');
    expect(pwa.applyIfPending.mock.calls).toEqual([['/results'], ['/record']]);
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
    expect(pwa.applyIfPending).not.toHaveBeenCalledWith(expect.any(String));
    expect(vi.mocked(router.push).mock.calls).toEqual([['/'], ['//evil.example']]);
  });

  it('applies it after back and forward, whose address already changed', () => {
    const { pwa, popstate } = setup(true);
    popstate();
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
    const { win, raw } = fakeWindow('complete', { location: { reload: vi.fn(), assign: vi.fn() } });
    pwaHost(win).reload();
    expect(raw.location.reload).toHaveBeenCalledOnce();
    pwaHost(win).navigate('/results');
    expect((raw.location as unknown as { assign: () => void }).assign).toHaveBeenCalledWith(
      '/results',
    );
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
