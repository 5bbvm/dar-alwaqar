import { describe, expect, it, vi } from 'vitest';
import { RUNTIME_CACHE_PREFIX, SKIP_WAITING, SW_URL } from './constants.ts';
import {
  APPLY_TIMEOUT_MS,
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
  const navigate = vi.fn();
  const tt = trustedTypes();
  const host = {
    serviceWorker: supported ? container : undefined,
    trustedTypes: tt,
    caches: undefined,
    afterLoad: (start: () => void) => {
      loaded = start;
    },
    reload,
    navigate,
  } as unknown as PwaHost;
  const pwa = startPwa(host);
  const load = async () => {
    loaded?.();
    await vi.waitFor(() => expect(container.register).toHaveBeenCalled());
    await Promise.resolve();
  };
  return { pwa, container, registration, reload, navigate, load, tt };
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
      navigate: vi.fn(),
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

  it('takes a navigation over: the new version is asked first, then the target loads', async () => {
    const { pwa, load, registration, container, navigate, reload } = setup({ waiting: true });
    await load();
    expect(pwa.applyIfPending('/results')).toBe(true);
    // A second navigation while the handover runs: no second message, and its target wins.
    expect(pwa.applyIfPending('/record')).toBe(true);
    expect(registration.waiting?.postMessage).toHaveBeenCalledOnce();
    expect(registration.waiting?.postMessage).toHaveBeenCalledWith(SKIP_WAITING);
    expect(navigate).not.toHaveBeenCalled();
    container.fire('controllerchange');
    container.fire('controllerchange');
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith('/record', false);
    expect(reload).not.toHaveBeenCalled();
    expect(pwa.applyIfPending('/later')).toBe(true);
    expect(navigate).toHaveBeenCalledOnce();
  });

  it('reloads in place after back or forward, whose address already changed', async () => {
    const { pwa, load, container, navigate, reload } = setup({ waiting: true });
    await load();
    expect(pwa.applyIfPending()).toBe(true);
    container.fire('controllerchange');
    expect(reload).toHaveBeenCalledOnce();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('loads the target anyway when the new version does not take over in time, and never reloads after', async () => {
    vi.useFakeTimers();
    try {
      const { pwa, load, container, navigate, reload } = setup({ waiting: true });
      await load();
      pwa.applyIfPending('/results');
      vi.advanceTimersByTime(APPLY_TIMEOUT_MS - 1);
      expect(navigate).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(navigate).toHaveBeenCalledWith('/results', false);
      container.fire('controllerchange');
      expect(navigate).toHaveBeenCalledOnce();
      expect(reload).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it('follows a version another tab applied at the next navigation, never at once', async () => {
    for (const waiting of [true, false]) {
      const { pwa, load, registration, container, navigate, reload } = setup({ waiting });
      await load();
      const listener = vi.fn();
      pwa.subscribe(listener);
      registration.waiting = null;
      container.fire('controllerchange');
      expect(pwa.pending()).toBe(true);
      expect(listener).toHaveBeenCalledTimes(waiting ? 0 : 1);
      expect(reload).not.toHaveBeenCalled();
      expect(navigate).not.toHaveBeenCalled();
      expect(pwa.applyIfPending('/results')).toBe(true);
      expect(navigate).toHaveBeenCalledWith('/results', false);
    }
  });

  it('leaves a navigation alone when nothing is pending, or the waiting version is gone', async () => {
    const idle = setup();
    await idle.load();
    expect(idle.pwa.applyIfPending('/results')).toBe(false);
    const gone = setup({ waiting: true });
    await gone.load();
    gone.registration.waiting = null;
    expect(gone.pwa.applyIfPending('/results')).toBe(false);
    for (const { navigate, reload } of [idle, gone]) {
      expect(navigate).not.toHaveBeenCalled();
      expect(reload).not.toHaveBeenCalled();
    }
  });

  it('waits while a page holds something not saved anywhere, then follows the next navigation', async () => {
    const { pwa, load, registration, container, navigate, reload } = setup({ waiting: true });
    await load();
    const [first, second] = [pwa.hold(), pwa.hold()];
    expect(pwa.applyIfPending('/results')).toBe(false);
    first();
    first();
    expect(pwa.applyIfPending()).toBe(false);
    // Another tab's takeover does not end the hold either.
    registration.waiting = null;
    container.fire('controllerchange');
    expect(pwa.applyIfPending('/results')).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    second();
    expect(pwa.applyIfPending('/results')).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/results', false);
  });

  it('keeps a redirect in place of the current entry', async () => {
    const { pwa, load, container, navigate } = setup({ waiting: true });
    await load();
    pwa.applyIfPending('/', true);
    container.fire('controllerchange');
    expect(navigate).toHaveBeenCalledWith('/', true);
  });

  it('never takes over a navigation that leaves the app', async () => {
    const { pwa, load, registration, navigate } = setup({ waiting: true });
    await load();
    for (const path of ['//evil.example/', 'https://evil.example/', 'results']) {
      expect(pwa.applyIfPending(path)).toBe(false);
    }
    expect(registration.waiting?.postMessage).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('notices a takeover by another tab even before its own registration', async () => {
    const { pwa, load, container, navigate } = setup();
    container.fire('controllerchange');
    expect(pwa.pending()).toBe(true);
    await load();
    expect(pwa.applyIfPending('/results')).toBe(true);
    expect(navigate).toHaveBeenCalledWith('/results', false);
  });

  it('watches for a new controller only on a page a worker controls', async () => {
    const { load, container } = setup({ controller: false });
    await load();
    expect(container.addEventListener).not.toHaveBeenCalledWith(
      'controllerchange',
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
    navigate: () => undefined,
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
