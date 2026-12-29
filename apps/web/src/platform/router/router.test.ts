import { describe, expect, it, vi } from 'vitest';
import { createBrowserHistory, holdBack, isAppPath } from './router.ts';

describe('isAppPath', () => {
  it.each(['/', '/login', '/results/2', '/a?b=c'])('accepts %s', (path) => {
    expect(isAppPath(path)).toBe(true);
  });

  it.each([
    '//evil.example',
    'https://evil.example/',
    'login',
    '/\\evil.example',
    '',
    `/a${String.fromCharCode(10)}b`,
    `/a${String.fromCharCode(0)}`,
  ])('rejects %j', (path) => {
    expect(isAppPath(path)).toBe(false);
  });
});

describe('createBrowserHistory', () => {
  it('pushes and replaces paths and notifies subscribers once per change', () => {
    window.history.replaceState(null, '', '/');
    const history = createBrowserHistory(window);
    const listener = vi.fn();
    const unsubscribe = history.subscribe(listener);
    history.push('/login');
    expect(history.path()).toBe('/login');
    history.push('/login');
    expect(listener).toHaveBeenCalledTimes(1);
    history.replace('/password');
    expect(history.path()).toBe('/password');
    expect(listener).toHaveBeenCalledTimes(2);
    unsubscribe();
    history.push('/');
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('notifies on back and forward navigation', () => {
    const history = createBrowserHistory(window);
    const listener = vi.fn();
    history.subscribe(listener);
    window.dispatchEvent(new PopStateEvent('popstate'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('refuses to navigate outside the app', () => {
    const history = createBrowserHistory(window);
    expect(() => history.push('//evil.example')).toThrow('Navigation outside the app');
    expect(() => history.replace('https://evil.example')).toThrow('Navigation outside the app');
  });
});

describe('holdBack (T0.7b)', () => {
  const popped = () =>
    new Promise<void>((resolve) =>
      window.addEventListener('popstate', () => resolve(), { once: true }),
    );

  it('keeps the page through back, then removes its entry on release', async () => {
    window.history.replaceState(null, '', '/settings');
    const start = window.history.length;
    const release = holdBack(window);
    expect(window.history.length).toBe(start + 1);
    const back = popped();
    window.history.back();
    await back;
    // The guard put itself back: still on the page, with the guard entry on top.
    expect(window.location.pathname).toBe('/settings');
    expect(window.history.state).toEqual({ 'dar.held': true });
    const releasing = popped();
    release();
    await releasing;
    expect(window.history.state).toBeNull();
    expect(window.location.pathname).toBe('/settings');
    release(); // A second release does nothing.
  });

  it('tells its owner about back, and can leave its entry for a page being left', async () => {
    window.history.replaceState(null, '', '/people/new');
    const onBack = vi.fn();
    const release = holdBack(window, onBack);
    const back = popped();
    window.history.back();
    await back;
    expect(onBack).toHaveBeenCalledOnce();
    const again = popped();
    window.history.back();
    await again;
    expect(onBack).toHaveBeenCalledTimes(2);
    const takeBack = vi.spyOn(window.history, 'back');
    release({ keepEntry: true });
    expect(takeBack).not.toHaveBeenCalled();
    takeBack.mockRestore();
    // What leaves takes the entry's place.
    const { length } = window.history;
    createBrowserHistory(window).replace('/settings');
    expect(window.history.length).toBe(length);
    expect(window.history.state).toBeNull();
  });

  it('reuses a guard entry still on top, so a quick release and hold leaves one entry', async () => {
    // A browser runs back later, as a task (jsdom runs it at once): a fake history with that timing.
    const entries: unknown[] = [null];
    let index = 0;
    const listeners = new Set<() => void>();
    const win = {
      location: { pathname: '/settings', search: '' },
      history: {
        get state() {
          return entries[index];
        },
        pushState(state: unknown) {
          entries.splice(index + 1, entries.length, state);
          index += 1;
        },
        back() {
          setTimeout(() => {
            index = Math.max(0, index - 1);
            for (const listener of listeners) listener();
          });
        },
      },
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    } as unknown as Window;
    const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

    // StrictMode: the first mount's release, then the second mount's hold before the back runs.
    holdBack(win)();
    const release = holdBack(win);
    await settle();
    expect(entries.slice(0, index + 1)).toEqual([null, { 'dar.held': true }]);
    release();
    await settle();
    expect(index).toBe(0);
  });

  it('does not hold a navigation made by the app', () => {
    window.history.replaceState(null, '', '/settings');
    const history = createBrowserHistory(window);
    const release = holdBack(window);
    history.push('/');
    expect(history.path()).toBe('/');
    release(); // Off the guard entry: nothing to remove.
    expect(window.location.pathname).toBe('/');
  });
});
