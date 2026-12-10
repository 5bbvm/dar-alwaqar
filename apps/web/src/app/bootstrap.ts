// Wires the app's services to the real browser (D-100): the entry only calls this and renders.
import { createApi } from '../platform/api/client.ts';
import { createInstall, type InstallHost, type PromptEvent } from '../platform/pwa/install.ts';
import { type PwaHost, startPwa, type TrustedTypesLike } from '../platform/pwa/register.ts';
import { createBrowserHistory } from '../platform/router/router.ts';
import type { AppServices } from './app.tsx';
import { type BrowserWindow, createBrowserEnv } from './browser.ts';
import { roleLayouts, shareLoads } from './role-layouts.ts';
import { createSessionStore } from './session.ts';

/** The browser objects the service-worker code uses; any of them may be missing. */
export function pwaHost(win: BrowserWindow): PwaHost {
  return {
    serviceWorker: 'serviceWorker' in win.navigator ? win.navigator.serviceWorker : undefined,
    trustedTypes: (win as { trustedTypes?: TrustedTypesLike }).trustedTypes,
    caches: 'caches' in win ? win.caches : undefined,
    afterLoad: (start) => {
      if (win.document.readyState === 'complete') start();
      else win.addEventListener('load', start, { once: true });
    },
    reload: () => win.location.reload(),
  };
}

/** The browser facts and events the install guidance reads (design §5.4). */
export function installHost(win: BrowserWindow): InstallHost {
  const storage = (): Storage | undefined => {
    try {
      return win.localStorage;
    } catch {
      return undefined;
    }
  };
  return {
    userAgent: win.navigator.userAgent,
    maxTouchPoints: win.navigator.maxTouchPoints,
    standalone:
      win.matchMedia('(display-mode: standalone)').matches ||
      (win.navigator as { standalone?: boolean }).standalone === true,
    onPrompt: (listener) =>
      win.addEventListener('beforeinstallprompt', (event) =>
        listener(event as unknown as PromptEvent),
      ),
    onInstalled: (listener) => win.addEventListener('appinstalled', listener),
    read: (key) => storage()?.getItem(key) ?? null,
    write: (key, value) => storage()?.setItem(key, value),
  };
}

export function createServices(win: BrowserWindow): AppServices {
  const session = createSessionStore();
  const history = createBrowserHistory(win);
  const pwa = startPwa(pwaHost(win));
  // A waiting version takes over at the next in-app navigation (V8).
  history.subscribe(() => pwa.applyIfPending());
  return {
    session,
    // Same origin only (the plan's P2.1): the API is served by the same Worker as the app.
    api: createApi(win.location.origin, session.signal),
    history,
    env: createBrowserEnv(win),
    layouts: shareLoads(roleLayouts),
    pwa,
    // Created at start, so the browser's install prompt is never missed.
    install: createInstall(installHost(win)),
  };
}
