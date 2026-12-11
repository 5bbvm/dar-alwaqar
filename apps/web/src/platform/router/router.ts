// The in-house router (D-101): the current path as an external store over the History API.
// Routing decisions live in the app (app/); this file only tracks and changes the location.

type Listener = () => void;

export interface RouterHistory {
  readonly path: () => string;
  readonly push: (path: string) => void;
  readonly replace: (path: string) => void;
  readonly subscribe: (listener: Listener) => () => void;
}

/** Same-origin, absolute paths only: a redirect target can never leave the app. */
export function isAppPath(path: string): boolean {
  const hasControl = [...path].some((char) => (char.codePointAt(0) ?? 0) < 0x20);
  return /^\/(?!\/)[^\\]*$/.test(path) && !hasControl;
}

/** A router over `window.history` and `popstate`. */
export function createBrowserHistory(win: Window = window): RouterHistory {
  const listeners = new Set<Listener>();
  const notify = (): void => {
    for (const listener of listeners) listener();
  };
  win.addEventListener('popstate', notify);
  const change = (method: 'pushState' | 'replaceState') => (path: string) => {
    if (!isAppPath(path)) throw new Error('Navigation outside the app');
    if (path === win.location.pathname) return;
    win.history[method](null, '', path);
    notify();
  };
  return {
    path: () => win.location.pathname,
    push: change('pushState'),
    replace: change('replaceState'),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}
