// Wires the app's services to the real browser (D-100): the entry only calls this and renders.
import { createApi } from '../platform/api/client.ts';
import { createInstall, type InstallHost, type PromptEvent } from '../platform/pwa/install.ts';
import { createPush, type PushHost } from '../platform/pwa/push.ts';
import {
  type PwaHost,
  type PwaUpdates,
  startPwa,
  type TrustedTypesLike,
} from '../platform/pwa/register.ts';
import { createBrowserHistory, isAppPath, type RouterHistory } from '../platform/router/router.ts';
import { currentReportArea, installErrorReports } from '../platform/telemetry/report.ts';
import { startVitals } from '../platform/telemetry/vitals.ts';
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
    navigate: (path, replace) => {
      if (replace) win.location.replace(path);
      else win.location.assign(path);
    },
  };
}

/**
 * A waiting version takes over at the next in-app navigation (V8, D-101 item 10). A link or a
 * redirect asks first, before the address changes, so nothing loads while the old worker hands over;
 * back and forward have already changed it, so they apply it after. A redirect keeps replacing
 * the current entry, so back never returns to the page that redirected. A link that changes only
 * the fragment stays in the document, as the router keeps it.
 */
export function updatingHistory(
  router: RouterHistory,
  pwa: Pick<PwaUpdates, 'applyIfPending'>,
): RouterHistory {
  // Back and forward: only a change of page applies it, never a change of the fragment alone.
  let shown = router.path();
  router.subscribe(() => {
    const now = router.path();
    if (now === shown) return;
    shown = now;
    pwa.applyIfPending();
  });
  const change = (method: 'push' | 'replace') => (path: string) => {
    const samePage =
      isAppPath(path) && new URL(path, 'http://app.invalid').pathname === router.path();
    if (isAppPath(path) && !samePage && pwa.applyIfPending(path, method === 'replace')) return;
    router[method](path);
  };
  return { ...router, push: change('push'), replace: change('replace') };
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

/** Push needs all three: an iPhone has them only in the app on its home screen. */
export function pushHost(win: BrowserWindow): PushHost {
  const has =
    'serviceWorker' in win.navigator &&
    'PushManager' in win &&
    typeof win.Notification === 'function';
  return {
    permission: () => (has ? win.Notification.permission : undefined),
    ask: () => win.Notification.requestPermission(),
    ready: () => win.navigator.serviceWorker.ready,
  };
}

export function createServices(win: BrowserWindow): AppServices {
  // First, so an error while starting is reported too (D-109).
  installErrorReports(win);
  startVitals(win, currentReportArea);
  const session = createSessionStore();
  const pwa = startPwa(pwaHost(win));
  const history = updatingHistory(createBrowserHistory(win), pwa);
  // Same origin only (the plan's P2.1): the API is served by the same Worker as the app.
  const api = createApi(win.location.origin, session.signal);
  return {
    session,
    api,
    history,
    env: createBrowserEnv(win),
    layouts: shareLoads(roleLayouts),
    pwa,
    // Created at start, so the browser's install prompt is never missed.
    install: createInstall(installHost(win)),
    push: createPush(pushHost(win), api),
  };
}
