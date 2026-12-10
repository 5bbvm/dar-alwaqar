import { describe, expect, it, vi } from 'vitest';
import { RUNTIME_CACHE_PREFIX, SKIP_WAITING, SW_URL } from './constants.ts';
import {
  FORGET_TIMEOUT_MS,
  POLICY_NAME,
  type PwaHost,
  startPwa,
  type TrustedTypesLike,
  workerScriptUrl,
} from './register.ts';

/** A minimal event target: listeners by type, fired by hand. */
function target() {
  const listeners = new Map<string, Set<() => void>>();
  return {
    addEventListener: vi.fn((type: string, listener: () => void) => {
      const set = listeners.get(type) ?? new Set();
      set.add(listener);
      listeners.set(type, set);
    }),
    fire: (type: string) => {
      for (const listener of listeners.get(type) ?? []) listener();
    },
  };
}

function trustedTypes() {
  const created: string[] = [];
  const tt: TrustedTypesLike & { created: string[] } = {
    created,
    createPolicy: (name, rules) => {
      created.push(name);
      return { createScriptURL: (input) => ({ trusted: rules.createScriptURL(input) }) };
    },
  };
  return tt;
}

function worker(state = 'installing') {
  return { ...target(), state, postMessage: vi.fn() };
}

function setup({
  controller = true,
  waiting = false,
  supported = true,
  register,
}: {
  controller?: boolean;
  waiting?: boolean;
  supported?: boolean;
  register?: () => Promise<unknown>;
} = {}) {
  const registration = {
    ...target(),
    waiting: waiting ? worker('installed') : null,
    installing: null as ReturnType<typeof worker> | null,
  };
  const container = {
    ...target(),
    controller: controller ? {} : null,
    register: vi.fn(register ?? (async () => registration)),
  };
  let loaded: (() => void) | undefined;
  const reload = vi.fn();
  const tt = trustedTypes();
  const host = {
    serviceWorker: supported ? container : undefined,
    trustedTypes: tt,
    caches: undefined,
    afterLoad: (start: () => void) => {
      loaded = start;
    },
    reload,
  } as unknown as PwaHost;
  const pwa = startPwa(host);
  const load = async () => {
    loaded?.();
    await vi.waitFor(() => expect(container.register).toHaveBeenCalled());
    await Promise.resolve();
  };
  return { pwa, container, registration, reload, load, tt };
}

describe('workerScriptUrl (R6)', () => {
  it('is the plain address without Trusted Types', () => {
    expect(workerScriptUrl(undefined)).toBe(SW_URL);
  });

  it('goes through the one dar-sw policy, created once per page', () => {
    const tt = trustedTypes();
    expect(workerScriptUrl(tt)).toEqual({ trusted: SW_URL });
    expect(workerScriptUrl(tt)).toEqual({ trusted: SW_URL });
    expect(tt.created).toEqual([POLICY_NAME]);
  });

  it('refuses every other address', () => {
    let rules: { createScriptURL: (input: string) => string } | undefined;
    const tt: TrustedTypesLike = {
      createPolicy: (_, given) => {
        rules = given;
        return { createScriptURL: given.createScriptURL };
      },
    };
    workerScriptUrl(tt);
    for (const other of ['/sw.js?x', '/evil.js', 'https://evil.example/sw.js', '//sw.js', '']) {
      expect(() => rules?.createScriptURL(other)).toThrow(TypeError);
    }
  });
});

describe('startPwa', () => {
  it('registers after load, over the whole origin, bypassing the HTTP cache for the script', async () => {
    const { container, load } = setup();
    expect(container.register).not.toHaveBeenCalled();
    await load();
    expect(container.register).toHaveBeenCalledWith(
      { trusted: SW_URL },
      { scope: '/', updateViaCache: 'none' },
    );
  });

  it('does nothing without service workers', () => {
    const { pwa } = setup({ supported: false });
    expect(pwa.pending()).toBe(false);
    pwa.applyIfPending();
  });

  it('survives a failed registration', async () => {
    const { pwa, load } = setup({ register: async () => Promise.reject(new Error('blocked')) });
    await load();
    expect(pwa.pending()).toBe(false);
  });

  it('survives a policy refusal', async () => {
    const host = {
      serviceWorker: { register: vi.fn(), addEventListener: vi.fn(), controller: null },
      trustedTypes: {
        createPolicy: () => {
          throw new TypeError('policy refused by the CSP');
        },
      },
      caches: undefined,
      afterLoad: (start: () => void) => start(),
      reload: vi.fn(),
    } as unknown as PwaHost;
    expect(() => startPwa(host)).not.toThrow();
    expect(host.serviceWorker?.register).not.toHaveBeenCalled();
  });

  it('reports a version already waiting when the page is controlled', async () => {
    const { pwa, load } = setup({ waiting: true });
    const listener = vi.fn();
    pwa.subscribe(listener);
    await load();
    expect(pwa.pending()).toBe(true);
    expect(listener).toHaveBeenCalledOnce();
  });

  it('reports a version that finishes installing, but not the first install', async () => {
    for (const controller of [true, false]) {
      const { pwa, load, registration } = setup({ controller });
      await load();
      const installing = worker();
      registration.installing = installing;
      registration.fire('updatefound');
      installing.state = 'installed';
      installing.fire('statechange');
      expect(pwa.pending()).toBe(controller);
    }
  });

  it('ignores an update that is found while nothing is installing, or not yet installed', async () => {
    const { pwa, load, registration } = setup();
    await load();
    registration.fire('updatefound');
    const installing = worker();
    registration.installing = installing;
    registration.fire('updatefound');
    installing.fire('statechange');
    expect(pwa.pending()).toBe(false);
  });

  it('stops telling a listener that unsubscribed', async () => {
    const { pwa, load } = setup({ waiting: true });
    const listener = vi.fn();
    pwa.subscribe(listener)();
    await load();
    expect(listener).not.toHaveBeenCalled();
  });

  it('lets the waiting version take over at a navigation, then reloads once it controls', async () => {
    const { pwa, load, registration, container, reload } = setup({ waiting: true });
    await load();
    pwa.applyIfPending();
    pwa.applyIfPending();
    expect(registration.waiting?.postMessage).toHaveBeenCalledOnce();
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith(SKIP_WAITING);
    expect(reload).not.toHaveBeenCalled();
    container.fire('controllerchange');
    expect(reload).toHaveBeenCalledOnce();
  });

  it('does nothing at a navigation when no version is waiting', async () => {
    const { pwa, load, container } = setup();
    await load();
    pwa.applyIfPending();
    expect(container.addEventListener).not.toHaveBeenCalledWith(
      'controllerchange',
      expect.anything(),
      expect.anything(),
    );
  });
});

describe('forgetRoleChunks (shared phones)', () => {
  const host = (caches: PwaHost['caches']): PwaHost => ({
    serviceWorker: undefined,
    trustedTypes: undefined,
    caches,
    afterLoad: () => undefined,
    reload: () => undefined,
  });

  it('deletes only the runtime caches', async () => {
    const deleted: string[] = [];
    const names = [
      `${RUNTIME_CACHE_PREFIX}v1`,
      'dar-shell-v1',
      'other',
      `${RUNTIME_CACHE_PREFIX}v2`,
    ];
    await startPwa(
      host({
        keys: async () => names,
        delete: async (name) => {
          deleted.push(name);
          return true;
        },
      }),
    ).forgetRoleChunks();
    expect(deleted).toEqual([`${RUNTIME_CACHE_PREFIX}v1`, `${RUNTIME_CACHE_PREFIX}v2`]);
  });

  it('never rejects, and gives up after its time limit', async () => {
    await expect(
      startPwa(
        host({ keys: async () => Promise.reject(new Error('x')), delete: async () => true }),
      ).forgetRoleChunks(),
    ).resolves.toBeUndefined();
    await expect(startPwa(host(undefined)).forgetRoleChunks()).resolves.toBeUndefined();
    vi.useFakeTimers();
    try {
      const done = startPwa(
        host({ keys: () => new Promise(() => undefined), delete: async () => true }),
      ).forgetRoleChunks();
      await vi.advanceTimersByTimeAsync(FORGET_TIMEOUT_MS);
      await expect(done).resolves.toBeUndefined();
    } finally {
      vi.useRealTimers();
    }
  });
});
