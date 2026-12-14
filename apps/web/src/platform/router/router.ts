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

const HELD = 'dar.held';

/**
 * Keeps the current page through the back gesture while something on it must not be left by
 * accident (T0.7b: an enrolment code shown once, design 4.7). It adds one history entry for the
 * same path and puts it back each time back pops it; the path never changes, so the router sees
 * nothing. The returned release removes the guard and its entry. A real navigation by the app
 * (push or replace) is not held.
 */
export function holdBack(win: Window = window): () => void {
  const here = (): string => win.location.pathname + win.location.search;
  const path = here();
  const held = (): boolean => {
    const state: unknown = win.history.state;
    return typeof state === 'object' && state !== null && HELD in state;
  };
  // Idempotent: a guard entry already on top (StrictMode's second mount, before the first
  // release's back has run) is reused, so the history never gathers spare guard entries.
  const arm = (): void => {
    if (!held()) win.history.pushState({ [HELD]: true }, '', path);
  };
  const rearm = (): void => {
    if (here() === path) arm();
  };
  arm();
  win.addEventListener('popstate', rearm);
  let released = false;
  return () => {
    if (released) return;
    released = true;
    win.removeEventListener('popstate', rearm);
    if (held()) win.history.back();
  };
}
