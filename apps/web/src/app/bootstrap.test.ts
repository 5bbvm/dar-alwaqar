import { describe, expect, it, vi } from 'vitest';
import { createServices, pwaHost } from './bootstrap.ts';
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
