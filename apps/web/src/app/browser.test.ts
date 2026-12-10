import { describe, expect, it, vi } from 'vitest';
import { type BrowserWindow, createBrowserEnv, LAST_ROLE_KEY, SESSION_CHANNEL } from './browser.ts';

class FakeChannel {
  static readonly made: FakeChannel[] = [];
  onmessage: (() => void) | null = null;
  readonly posted: unknown[] = [];
  readonly name: string;
  constructor(name: string) {
    this.name = name;
    FakeChannel.made.push(this);
  }
  postMessage(message: unknown): void {
    this.posted.push(message);
  }
}

function fakeWindow({
  storage = new Map<string, string>(),
  broadcast = true,
  storageThrows = false,
  onLine = true,
}: {
  storage?: Map<string, string>;
  broadcast?: boolean;
  storageThrows?: boolean;
  onLine?: boolean;
} = {}) {
  const listeners = new Map<string, (event: unknown) => void>();
  const history = {
    state: null as unknown,
    replaceState: vi.fn((state: unknown) => {
      history.state = state;
    }),
  };
  const location = { reload: vi.fn(), replace: vi.fn() };
  const localStorage = {
    getItem: (key: string) => storage.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (storageThrows) throw new Error('quota');
      storage.set(key, value);
    },
    removeItem: (key: string) => {
      storage.delete(key);
    },
  };
  const win = {
    history,
    location,
    navigator: { onLine },
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      listeners.set(type, listener);
    },
    ...(broadcast ? { BroadcastChannel: FakeChannel } : {}),
  };
  Object.defineProperty(win, 'localStorage', {
    get: () => {
      if (storageThrows === true && broadcast === false) throw new Error('denied');
      return localStorage;
    },
  });
  return {
    win: win as unknown as BrowserWindow,
    history,
    location,
    storage,
    fire: (type: string, event: unknown) => listeners.get(type)?.(event),
  };
}

describe('createBrowserEnv', () => {
  it('replaces and reloads the page through location', () => {
    const { win, location } = fakeWindow();
    const env = createBrowserEnv(win);
    env.replace('/login');
    env.reload();
    expect(location.replace).toHaveBeenCalledWith('/login');
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('knows when the browser is offline', () => {
    expect(createBrowserEnv(fakeWindow().win).online()).toBe(true);
    expect(createBrowserEnv(fakeWindow({ onLine: false }).win).online()).toBe(false);
  });

  it('tells other tabs about a session change, and reloads when told (S8)', () => {
    const { win, location } = fakeWindow();
    const env = createBrowserEnv(win);
    const channel = FakeChannel.made.at(-1);
    expect(channel?.name).toBe(SESSION_CHANNEL);
    env.broadcast();
    expect(channel?.posted).toEqual(['changed']);
    channel?.onmessage?.();
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('works without BroadcastChannel', () => {
    const { win } = fakeWindow({ broadcast: false });
    expect(() => createBrowserEnv(win).broadcast()).not.toThrow();
  });

  it('reloads a page restored from the back/forward cache, and only that (S8)', () => {
    const { win, location, fire } = fakeWindow();
    createBrowserEnv(win);
    fire('pageshow', { persisted: false });
    expect(location.reload).not.toHaveBeenCalled();
    fire('pageshow', { persisted: true });
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('remembers a non-admin role and never writes admin (S9)', () => {
    const { win, storage } = fakeWindow();
    const env = createBrowserEnv(win);
    env.rememberRole('teacher');
    expect(storage.get(LAST_ROLE_KEY)).toBe('teacher');
    expect(env.lastRole()).toBe('teacher');
    env.rememberRole('admin');
    expect(storage.has(LAST_ROLE_KEY)).toBe(false);
    env.rememberRole('parent');
    env.forgetRole();
    expect(storage.has(LAST_ROLE_KEY)).toBe(false);
  });

  it('never acts on an admin or unknown hint, even if one was stored (S9)', () => {
    for (const value of ['admin', 'owner', '']) {
      const { win } = fakeWindow({ storage: new Map([[LAST_ROLE_KEY, value]]) });
      expect(createBrowserEnv(win).lastRole()).toBeUndefined();
    }
  });

  it('carries on when storage refuses to write or cannot be opened', () => {
    const refusing = fakeWindow({ storageThrows: true });
    const env = createBrowserEnv(refusing.win);
    expect(() => env.rememberRole('student')).not.toThrow();
    expect(env.lastRole()).toBeUndefined();

    const missing = fakeWindow({ storageThrows: true, broadcast: false });
    const bare = createBrowserEnv(missing.win);
    expect(() => bare.rememberRole('student')).not.toThrow();
    expect(bare.lastRole()).toBeUndefined();
  });

  it('reloads once after a chunk failure, then lets the error screen show (S7)', () => {
    const { win, location, history } = fakeWindow();
    history.state = { kept: 1 };
    const env = createBrowserEnv(win);
    expect(env.reloadOnce()).toBe(true);
    expect(location.reload).toHaveBeenCalledOnce();
    expect(history.state).toEqual({ kept: 1, darReloaded: true });
    expect(env.reloadOnce()).toBe(false);
    expect(location.reload).toHaveBeenCalledOnce();
  });

  it('allows a new reload once a layout has loaded', () => {
    const { win, history } = fakeWindow();
    const env = createBrowserEnv(win);
    env.clearReloadMarker();
    expect(history.replaceState).not.toHaveBeenCalled();
    env.reloadOnce();
    env.clearReloadMarker();
    expect(history.state).toEqual({});
    expect(env.reloadOnce()).toBe(true);
  });
});
