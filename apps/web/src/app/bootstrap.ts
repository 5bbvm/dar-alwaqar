// Wires the app's services to the real browser (D-100): the entry only calls this and renders.
import { createApi } from '../platform/api/client.ts';
import { createBrowserHistory } from '../platform/router/router.ts';
import type { AppServices } from './app.tsx';
import { type BrowserWindow, createBrowserEnv } from './browser.ts';
import { roleLayouts, shareLoads } from './role-layouts.ts';
import { createSessionStore } from './session.ts';

export function createServices(win: BrowserWindow): AppServices {
  const session = createSessionStore();
  return {
    session,
    // Same origin only (the plan's P2.1): the API is served by the same Worker as the app.
    api: createApi(win.location.origin, session.signal),
    history: createBrowserHistory(win),
    env: createBrowserEnv(win),
    layouts: shareLoads(roleLayouts),
  };
}
