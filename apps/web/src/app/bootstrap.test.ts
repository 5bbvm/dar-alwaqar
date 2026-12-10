import { describe, expect, it, vi } from 'vitest';
import { createServices, installHost, pwaHost } from './bootstrap.ts';
import type { BrowserWindow } from './browser.ts';

describe('createServices', () => {
  it('wires the services to the page, with the session not yet known', () => {
    const services = createServices(window);
    expect(services.session.get()).toEqual({ status: 'loading' });
    expect(services.history.path()).toBe(window.location.pathname);
    expect(Object.keys(services.layouts).sort()).toEqual(['admin', 'parent', 'student', 'teacher']);
    expect(services.pwa.pending()).toBe(false);
  });

  it('offers a waiting version the next in-app navigation', () => {
    const services = createServices(window);
    const apply = vi.spyOn(services.pwa, 'applyIfPending');
    services.history.push('/somewhere-else');
    expect(apply).toHaveBeenCalledOnce();
    services.history.replace('/');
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

  it('reloads the page', () => {
    const { win, raw } = fakeWindow('complete');
    pwaHost(win).reload();
    expect(raw.location.reload).toHaveBeenCalledOnce();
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
