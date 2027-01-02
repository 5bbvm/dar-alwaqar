import type { Role } from '@dar-alwaqar/shared';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { SignInStepModule, SignInStepProps } from '../features/auth/sign-in-step.ts';
import type { RoleLayoutProps } from '../features/shell/types.ts';
import type { Api, ApiResult, CurrentUser, LoginResult } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';
import { ChunkLoadError } from '../platform/pwa/chunk.ts';
import { fakeInstall } from '../testing/install.ts';
import { createMemoryHistory } from '../testing/memory-history.ts';
import { fakePush } from '../testing/push.ts';
import { App, type AppServices, signOut, startSession, switchRole } from './app.tsx';
import { type BrowserEnv, type BrowserWindow, createBrowserEnv } from './browser.ts';
import type { LayoutLoaders, LayoutModule } from './role-layouts.ts';
import { createSessionStore } from './session.ts';

const USER: CurrentUser = {
  personId: 'p'.repeat(32),
  fullName: null,
  gender: null,
  activeRole: 'parent',
  roles: ['parent', 'teacher'],
  mustChangePassword: false,
};
const REF = 'r'.repeat(32);
const ok = <T,>(data: T): ApiResult<T> => ({ ok: true, data });
const problem = <T,>(status: number, code: string, retry?: number): ApiResult<T> => ({
  ok: false,
  failure: {
    kind: 'problem',
    status,
    code: code as never,
    requestId: REF,
    retryAfterSeconds: retry,
    issues: [],
  },
});
const offline = <T,>(): ApiResult<T> => ({ ok: false, failure: { kind: 'network' } });

/** The props the fake layout last received, so tests can drive the session actions. */
let layoutProps: RoleLayoutProps | undefined;

function FakeLayout(props: RoleLayoutProps) {
  layoutProps = props;
  const { onLoaded } = props;
  useEffect(() => {
    onLoaded();
  }, [onLoaded]);
  return <h1>{`layout:${props.user.activeRole}`}</h1>;
}
const MODULE: LayoutModule = { default: FakeLayout };

/** The props the fake second-factor step last received (T0.7b). */
let stepProps: SignInStepProps | undefined;
function FakeStep(props: SignInStepProps) {
  stepProps = props;
  return <h1>{`step:${props.step.stage}`}</h1>;
}
const STEP_MODULE: SignInStepModule = { default: FakeStep };

/** A layout with a bug: it throws while rendering. */
function Broken(): never {
  throw new Error('a bug in a screen');
}

function setup({
  path = '/',
  me = ok(USER),
  layouts = {},
  hint,
  reloadOnce = true,
  online = true,
  lastRole,
  signInStep = vi.fn(async () => STEP_MODULE),
}: {
  signInStep?: () => Promise<SignInStepModule>;
  path?: string;
  me?: ApiResult<CurrentUser>;
  layouts?: Partial<LayoutLoaders>;
  hint?: Role;
  reloadOnce?: boolean;
  online?: boolean;
  /** A real hint reader, instead of the fixed `hint`. */
  lastRole?: () => Role | undefined;
} = {}) {
  layoutProps = undefined;
  const session = createSessionStore();
  const history = createMemoryHistory(path);
  const api = {
    request: async () => offline<never>(),
    me: vi.fn(async () => me),
    login: vi.fn(async (): Promise<ApiResult<LoginResult>> => ok({ kind: 'user', user: USER })),
    logout: vi.fn(async (): Promise<ApiResult<null>> => ok(null)),
    changePassword: vi.fn(async () => ok(USER)),
    reauth: vi.fn(async () => ok(USER)),
    switchRole: vi.fn(async (role: Role) => ok({ ...USER, activeRole: role })),
    // The second-factor step's calls (T0.7b): the step itself is faked below, so none is made.
    mfaTotp: vi.fn(async () => offline<CurrentUser>()),
    mfaPasskeyOptions: vi.fn(async () => offline<never>()),
    mfaPasskey: vi.fn(async () => offline<CurrentUser>()),
    mfaCode: vi.fn(async () => offline<never>()),
    enrolTotp: vi.fn(async () => offline<never>()),
    enrolTotpConfirm: vi.fn(async () => offline<never>()),
    enrolPasskeyOptions: vi.fn(async () => offline<never>()),
    enrolPasskey: vi.fn(async () => offline<never>()),
    admins: vi.fn(async () => offline<never>()),
    notices: vi.fn(async () => offline<never>()),
    noticesSeen: vi.fn(async () => offline<never>()),
    peerReset: vi.fn(async () => offline<never>()),
    latestBackup: vi.fn(async () => offline<never>()),
    downloadBackup: vi.fn(async () => offline<never>()),
  } satisfies Api;
  const env = {
    replace: vi.fn(),
    reload: vi.fn(),
    online: vi.fn(() => online),
    broadcast: vi.fn(),
    rememberRole: vi.fn(),
    forgetRole: vi.fn(),
    lastRole: vi.fn(lastRole ?? (() => hint)),
    reloadOnce: vi.fn(() => reloadOnce),
    clearReloadMarker: vi.fn(),
  } satisfies BrowserEnv;
  const loaders = {
    admin: vi.fn(async () => MODULE),
    teacher: vi.fn(async () => MODULE),
    parent: vi.fn(async () => MODULE),
    student: vi.fn(async () => MODULE),
    ...layouts,
  };
  const pwaListeners = new Set<() => void>();
  let updatePending = false;
  const pwa = {
    pending: () => updatePending,
    subscribe: (listener: () => void) => {
      pwaListeners.add(listener);
      return () => pwaListeners.delete(listener);
    },
    hold: () => () => undefined,
    applyIfPending: vi.fn(),
    forgetRoleChunks: vi.fn(async () => undefined),
    /** Test only: a new version became ready. */
    announce: () => {
      updatePending = true;
      for (const listener of pwaListeners) listener();
    },
  };
  const push = fakePush();
  const services: AppServices = {
    session,
    history,
    api,
    env,
    layouts: loaders,
    pwa,
    install: fakeInstall(),
    push,
    wait: async () => undefined,
    signInStep,
  };
  const start = async () => {
    await act(async () => {
      await startSession(services);
    });
  };
  render(<App services={services} />);
  return { services, session, history, api, env, loaders, start, pwa, push };
}

const press = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
};
const type = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('the session gate', () => {
  it('shows the loading skeleton until the first /me answers', () => {
    setup();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('opens the role layout for a signed-in user and remembers the role', async () => {
    const { start, env, history } = setup({ path: '/login' });
    await start();
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
    expect(env.rememberRole).toHaveBeenCalledWith('parent');
    expect(history.path()).toBe('/');
    expect(env.clearReloadMarker).toHaveBeenCalled();
  });

  it('starts loading the hinted layout together with /me (design V8)', async () => {
    const order: string[] = [];
    const teacher = vi.fn(async () => {
      order.push('layout');
      return MODULE;
    });
    const { start, api } = setup({ hint: 'teacher', layouts: { teacher } });
    api.me.mockImplementation(async () => {
      order.push('me');
      return ok(USER);
    });
    await start();
    expect(order).toEqual(['layout', 'me']);
  });

  it('ignores a failed early load: the layout loads again when needed', async () => {
    const parent = vi
      .fn<() => Promise<LayoutModule>>()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(MODULE);
    const { start } = setup({ hint: 'parent', layouts: { parent } });
    await start();
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
  });

  it('sends a first-time visitor to the login screen without the session-ended notice', async () => {
    const { start, history } = setup({ path: '/results', me: problem(401, 'unauthenticated') });
    await start();
    expect(screen.getByRole('heading', { name: strings.login.title })).toBeTruthy();
    expect(screen.queryByText(strings.errors.sessionEnded)).toBeNull();
    expect(history.path()).toBe('/login');
  });

  it('shows the error screen with the reference when /me fails, and retries', async () => {
    const { start, api } = setup({ me: problem(500, 'internal_error') });
    await start();
    expect(screen.getByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    expect(screen.getByText(REF)).toBeTruthy();
    api.me.mockResolvedValueOnce(ok(USER));
    await press(strings.errors.retry);
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
  });

  it('says that the service is closed, without a reference, and retries', async () => {
    const { start, api } = setup({ me: problem(503, 'service_unavailable') });
    await start();
    expect(screen.getByRole('heading', { name: strings.errorScreen.closedTitle })).toBeTruthy();
    expect(screen.getByText(strings.errorScreen.closedBody)).toBeTruthy();
    expect(screen.queryByText(REF)).toBeNull();
    api.me.mockResolvedValueOnce(ok(USER));
    await press(strings.errors.retry);
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
  });

  it('shows the error screen without a reference when offline', async () => {
    const { start } = setup({ me: offline() });
    await start();
    expect(screen.getByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    expect(screen.queryByText(strings.errors.reference)).toBeNull();
  });

  it('signs in from the login screen and lands on the home', async () => {
    const { start, history, api } = setup({ me: problem(401, 'unauthenticated') });
    await start();
    type(strings.login.code, '12345678');
    type(strings.login.password, 'a synthetic password');
    await press(strings.login.submit);
    expect(api.login).toHaveBeenCalledOnce();
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
    expect(history.path()).toBe('/');
  });

  it('goes to the login screen with the notice when a session in use ends', async () => {
    const { start, session, history } = setup({ path: '/results' });
    await start();
    await act(async () => session.signal('unauthenticated'));
    expect(screen.getByText(strings.errors.sessionEnded)).toBeTruthy();
    expect(history.path()).toBe('/login');
  });

  it('keeps a user with a temporary password on the forced change, with no skip', async () => {
    const { start, history } = setup({
      path: '/results',
      me: ok({ ...USER, mustChangePassword: true }),
    });
    await start();
    expect(screen.getByRole('heading', { name: strings.passwordChange.title })).toBeTruthy();
    expect(history.path()).toBe('/password');
    await act(async () => history.push('/'));
    expect(history.path()).toBe('/password');
  });

  it('moves to the forced change when any answer says it is due', async () => {
    const { start, session } = setup();
    await start();
    await act(async () => session.signal('password_change_required'));
    expect(screen.getByRole('heading', { name: strings.passwordChange.title })).toBeTruthy();
  });

  it('confirms the changed password with a toast and opens the home', async () => {
    const { start, history } = setup({ me: ok({ ...USER, mustChangePassword: true }) });
    await start();
    type(strings.passwordChange.newPassword, 'a long fresh phrase');
    type(strings.passwordChange.confirm, 'a long fresh phrase');
    await press(strings.passwordChange.submit);
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe(strings.passwordChange.done);
    expect(history.path()).toBe('/');
  });

  it('signs out from the forced change through the same action', async () => {
    const { start, env } = setup({ me: ok({ ...USER, mustChangePassword: true }) });
    await start();
    await press(strings.passwordChange.signOut);
    expect(env.replace).toHaveBeenCalledWith('/login');
  });
});

describe('the role layout load', () => {
  const chunkFailure = () =>
    vi.fn(async (): Promise<LayoutModule> => Promise.reject(new ChunkLoadError(new Error('404'))));
  const quiet = () => vi.spyOn(console, 'error').mockImplementation(() => undefined);

  it('reloads once when the layout fails to download (S7)', async () => {
    const { start, env } = setup({ layouts: { parent: chunkFailure() } });
    quiet();
    await start();
    await vi.waitFor(() => expect(env.reloadOnce).toHaveBeenCalledOnce());
    expect(screen.queryByRole('heading', { name: strings.errorScreen.title })).toBeNull();
    expect(document.querySelector('[aria-busy="true"]')).not.toBeNull();
  });

  it('shows the error screen when the reload did not help, and reloads on retry', async () => {
    const { start, env } = setup({ reloadOnce: false, layouts: { parent: chunkFailure() } });
    quiet();
    await start();
    expect(await screen.findByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    await press(strings.errors.retry);
    expect(env.reload).toHaveBeenCalledOnce();
  });

  it('never reloads while offline: a reload would land on the browser’s offline page', async () => {
    const { start, env } = setup({ online: false, layouts: { parent: chunkFailure() } });
    quiet();
    await start();
    expect(await screen.findByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    expect(env.reloadOnce).not.toHaveBeenCalled();
  });

  it('never reloads for an error in a screen, so nothing can loop', async () => {
    const { start, env } = setup({ layouts: { parent: vi.fn(async () => ({ default: Broken })) } });
    quiet();
    await start();
    expect(await screen.findByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    expect(env.reloadOnce).not.toHaveBeenCalled();
  });

  it('gives the layout the same one-reload rule for its own lazy parts', async () => {
    const online = setup();
    await online.start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    expect(layoutProps?.onChunkFailure()).toBe(true);
    expect(online.env.reloadOnce).toHaveBeenCalledOnce();
    cleanup();

    const offline = setup({ online: false });
    await offline.start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    expect(layoutProps?.onChunkFailure()).toBe(false);
    expect(offline.env.reloadOnce).not.toHaveBeenCalled();
  });

  it('never loads the admin layout from a stored admin hint (S9)', async () => {
    const storage = new Map([['dar.lastRole', 'admin']]);
    const win = {
      localStorage: {
        getItem: (key: string) => storage.get(key) ?? null,
        setItem: () => undefined,
        removeItem: () => undefined,
      },
      addEventListener: () => undefined,
      location: window.location,
      history: window.history,
      navigator: window.navigator,
    } as unknown as BrowserWindow;
    const real = createBrowserEnv(win);
    const { start, loaders } = setup({ lastRole: real.lastRole });
    await start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    expect(loaders.admin).not.toHaveBeenCalled();
  });
});

describe('the update notice (V8)', () => {
  it('says once that a new version is ready, on any screen', async () => {
    const { start, pwa } = setup({ me: problem(401, 'unauthenticated') });
    await start();
    expect(screen.queryByText(strings.pwa.updateReady)).toBeNull();
    act(() => pwa.announce());
    expect(await screen.findByText(strings.pwa.updateReady)).toBeTruthy();
    expect(screen.getAllByText(strings.pwa.updateReady)).toHaveLength(1);
  });
});

describe('the notifications on this phone (T3.2)', () => {
  it('registers it again at every start, and right after a new password', async () => {
    const first = setup();
    await first.start();
    expect(first.push.refresh).toHaveBeenCalledOnce();
    cleanup();
    const { start, push } = setup({ me: ok({ ...USER, mustChangePassword: true }) });
    await start();
    expect(push.refresh).not.toHaveBeenCalled();
    type(strings.passwordChange.newPassword, 'a long fresh phrase');
    type(strings.passwordChange.confirm, 'a long fresh phrase');
    await press(strings.passwordChange.submit);
    await vi.waitFor(() => expect(push.refresh).toHaveBeenCalledOnce());
  });
});

describe('signOut', () => {
  it('forgets the role, tells the other tabs and replaces the page', async () => {
    const { services, env } = setup();
    void signOut(services);
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
    expect(env.forgetRole).toHaveBeenCalledOnce();
    expect(env.broadcast).toHaveBeenCalledOnce();
  });

  it('removes the cached role code before the page is replaced (shared phones)', async () => {
    const { services, env, pwa } = setup();
    let release = (): void => undefined;
    pwa.forgetRoleChunks.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (release = () => resolve(undefined))),
    );
    void signOut(services);
    await vi.waitFor(() => expect(pwa.forgetRoleChunks).toHaveBeenCalledOnce());
    expect(env.replace).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
  });

  it('takes the phone off the pushes first, while the session lives', async () => {
    const { services, api, push } = setup();
    let release = (): void => undefined;
    push.forget.mockImplementationOnce(
      () => new Promise<undefined>((resolve) => (release = () => resolve(undefined))),
    );
    void signOut(services);
    await vi.waitFor(() => expect(push.forget).toHaveBeenCalledOnce());
    expect(api.logout).not.toHaveBeenCalled();
    release();
    await vi.waitFor(() => expect(api.logout).toHaveBeenCalledOnce());
    expect(push.refresh).not.toHaveBeenCalled();
  });

  it('puts the phone back when sign-out fails', async () => {
    const { services, api, push } = setup();
    api.logout.mockResolvedValueOnce(offline());
    await signOut(services);
    expect(push.refresh).toHaveBeenCalledOnce();
  });

  it('keeps the cached code when sign-out fails', async () => {
    const { services, api, pwa } = setup();
    api.logout.mockResolvedValueOnce(offline());
    await signOut(services);
    expect(pwa.forgetRoleChunks).not.toHaveBeenCalled();
  });

  it('treats a 401 as signed out, without routing in-app meanwhile', async () => {
    const { services, start, api, env, session } = setup();
    await start();
    api.logout.mockImplementation(async () => {
      session.signal('unauthenticated');
      return problem(401, 'unauthenticated');
    });
    void signOut(services);
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
    expect(session.get().status).toBe('leaving');
    expect(screen.queryByText(strings.errors.sessionEnded)).toBeNull();
  });

  it('shows nothing personal while the page is replaced', async () => {
    const { start, env } = setup();
    await start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    await act(async () => {
      void layoutProps?.onSignOut();
    });
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
    expect(screen.queryByRole('heading', { name: 'layout:parent' })).toBeNull();
  });

  it('says the service is busy on a 503, not to check the connection', async () => {
    const { services, api } = setup();
    api.logout.mockResolvedValueOnce(problem(503, 'service_busy'));
    expect(await signOut(services)).toEqual({ text: strings.errors.busy });
    api.logout.mockResolvedValueOnce(problem(503, 'service_unavailable'));
    expect(await signOut(services)).toEqual({ text: strings.errors.closed });
  });

  it('does not pretend to sign out when the request fails (S8)', async () => {
    const { services, api, env, session } = setup();
    api.logout.mockResolvedValueOnce(offline());
    expect(await signOut(services)).toEqual({ text: strings.shell.signOutFailed });
    api.logout.mockResolvedValueOnce(problem(500, 'internal_error'));
    expect(await signOut(services)).toEqual({ text: strings.shell.signOutFailed, requestId: REF });
    expect(env.replace).not.toHaveBeenCalled();
    session.signal('unauthenticated');
    expect(session.get().status).toBe('signedOut');
  });

  it('is what the layout calls', async () => {
    const { start, env } = setup();
    await start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    void layoutProps?.onSignOut();
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
  });
});

describe('switchRole', () => {
  it('remembers the new role, tells the other tabs and reloads into the home', async () => {
    const { services, env, api } = setup();
    void switchRole(services, 'teacher');
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/'));
    expect(api.switchRole).toHaveBeenCalledWith('teacher');
    expect(env.rememberRole).toHaveBeenCalledWith('teacher');
    expect(env.broadcast).toHaveBeenCalledOnce();
  });

  it('answers each failure with its message', async () => {
    const { services, api, env } = setup();
    const cases: [ApiResult<CurrentUser>, { text: string; requestId?: string }][] = [
      [problem(403, 'forbidden'), { text: strings.shell.roleSwitchDenied }],
      [offline(), { text: strings.errors.offline }],
      [problem(503, 'service_busy'), { text: strings.errors.busy }],
      [problem(503, 'service_unavailable'), { text: strings.errors.closed }],
      [problem(429, 'too_many_attempts'), { text: strings.errors.tooManyAttempts }],
      [problem(500, 'internal_error'), { text: strings.errors.unexpected, requestId: REF }],
    ];
    for (const [answer, message] of cases) {
      api.switchRole.mockResolvedValueOnce(answer);
      expect(await switchRole(services, 'teacher')).toEqual(message);
    }
    expect(env.replace).not.toHaveBeenCalled();
  });

  it('shows nothing of the previous role while the page is replaced', async () => {
    const { start, env } = setup();
    await start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    await act(async () => {
      void layoutProps?.onSwitchRole('teacher');
    });
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/'));
    expect(screen.queryByRole('heading', { name: 'layout:parent' })).toBeNull();
  });

  it('goes to the login screen with the notice when the session ended meanwhile', async () => {
    const { start, api, session, history } = setup();
    await start();
    api.switchRole.mockImplementationOnce(async () => {
      session.signal('unauthenticated');
      return problem(401, 'unauthenticated');
    });
    await act(async () => {
      await layoutProps?.onSwitchRole('teacher');
    });
    expect(screen.getByText(strings.errors.sessionEnded)).toBeTruthy();
    expect(history.path()).toBe('/login');
  });

  it('goes to the forced change when the answer says a password change is due', async () => {
    const { start, api, session } = setup();
    await start();
    api.switchRole.mockImplementationOnce(async () => {
      session.signal('password_change_required');
      return problem(403, 'password_change_required');
    });
    await act(async () => {
      await layoutProps?.onSwitchRole('teacher');
    });
    expect(screen.getByRole('heading', { name: strings.passwordChange.title })).toBeTruthy();
  });

  it('is what the layout calls', async () => {
    const { start, api } = setup();
    await start();
    await screen.findByRole('heading', { name: 'layout:parent' });
    api.switchRole.mockResolvedValueOnce(problem(403, 'forbidden') as ApiResult<CurrentUser>);
    expect(await layoutProps?.onSwitchRole('teacher')).toEqual({
      text: strings.shell.roleSwitchDenied,
    });
  });
});

describe('the admin second-factor step (T0.7b)', () => {
  const STEP = { stage: 'verify' as const, factors: ['passkey' as const, 'totp' as const] };
  const ADMIN_USER: CurrentUser = { ...USER, activeRole: 'admin', roles: ['admin'] };

  async function openStep(options: Parameters<typeof setup>[0] = {}) {
    const context = setup({ me: problem(401, 'unauthenticated'), ...options });
    context.api.login.mockResolvedValueOnce(ok({ kind: 'step', step: STEP }));
    stepProps = undefined;
    await context.start();
    type(strings.login.code, '12345678');
    type(strings.login.password, 'a synthetic password');
    await press(strings.login.submit);
    return context;
  }

  it('loads the step lazily on a 202 and keeps the login address', async () => {
    const { services, history, session } = await openStep();
    expect(await screen.findByRole('heading', { name: 'step:verify' })).toBeTruthy();
    expect(services.signInStep).toHaveBeenCalledOnce();
    expect(stepProps?.step).toEqual(STEP);
    expect(session.get()).toEqual({ status: 'step', step: STEP });
    expect(history.path()).toBe('/login');
  });

  it('never loads the step for a non-admin sign-in', async () => {
    const { services, start } = setup({ me: problem(401, 'unauthenticated') });
    await start();
    type(strings.login.code, '12345678');
    type(strings.login.password, 'a synthetic password');
    await press(strings.login.submit);
    expect(await screen.findByRole('heading', { name: 'layout:parent' })).toBeTruthy();
    expect(services.signInStep).not.toHaveBeenCalled();
  });

  it('opens the admin layout once the step reports a session', async () => {
    const { env } = await openStep();
    await screen.findByRole('heading', { name: 'step:verify' });
    await act(async () => stepProps?.onSignedIn(ADMIN_USER));
    expect(await screen.findByRole('heading', { name: 'layout:admin' })).toBeTruthy();
    expect(env.rememberRole).toHaveBeenCalledWith('admin');
  });

  it('on «إلغاء», shows the login form, ends the step on the server, and drops its code', async () => {
    const { api, pwa, session } = await openStep();
    await screen.findByRole('heading', { name: 'step:verify' });
    // The store changes before the server is asked (plan finding 11).
    let statusAtLogout: string | undefined;
    api.logout.mockImplementationOnce(async () => {
      statusAtLogout = session.get().status;
      return ok(null);
    });
    await act(async () => stepProps?.onCancel());
    expect(statusAtLogout).toBe('signedOut');
    expect(session.get()).toEqual({ status: 'signedOut', notice: undefined });
    expect(screen.getByRole('heading', { name: strings.login.title })).toBeTruthy();
    expect(api.logout).toHaveBeenCalledOnce();
    expect(pwa.forgetRoleChunks).toHaveBeenCalledOnce();
  });

  it('ignores a step event that arrives after «إلغاء», and ends a session it opened late', async () => {
    const { api, session, env } = await openStep();
    await screen.findByRole('heading', { name: 'step:verify' });
    const late = stepProps;
    await act(async () => late?.onCancel());
    expect(api.logout).toHaveBeenCalledOnce();
    // A dead-step answer from the cancelled flow changes nothing.
    await act(async () => late?.onEnded(strings.errors.sessionEnded));
    expect(session.get()).toEqual({ status: 'signedOut', notice: undefined });
    // A factor the server accepted after the cancel: no layout, and that session is ended.
    await act(async () => late?.onSignedIn(ADMIN_USER));
    expect(session.get().status).toBe('signedOut');
    expect(screen.getByRole('heading', { name: strings.login.title })).toBeTruthy();
    expect(env.rememberRole).not.toHaveBeenCalled();
    expect(api.logout).toHaveBeenCalledTimes(2);
  });

  it('when the step dies, shows its notice without calling the server', async () => {
    const { api, pwa } = await openStep();
    await screen.findByRole('heading', { name: 'step:verify' });
    await act(async () => stepProps?.onEnded(strings.errors.sessionEnded));
    expect(screen.getByText(strings.errors.sessionEnded)).toBeTruthy();
    expect(api.logout).not.toHaveBeenCalled();
    expect(pwa.forgetRoleChunks).toHaveBeenCalledOnce();
  });

  it('reloads once when the step fails to download, as a layout does', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const { env } = await openStep({
      signInStep: vi.fn(async (): Promise<SignInStepModule> => {
        throw new ChunkLoadError(new Error('404'));
      }),
    });
    await vi.waitFor(() => expect(env.reloadOnce).toHaveBeenCalledOnce());
  });
});
