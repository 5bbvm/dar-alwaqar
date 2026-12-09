import { describe, expect, it, vi } from 'vitest';
import { createBrowserHistory, isAppPath } from './router.ts';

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
