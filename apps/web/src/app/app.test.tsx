import type { Role } from '@dar-alwaqar/shared';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { useEffect } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { RoleLayoutProps } from '../features/shell/types.ts';
import type { Api, ApiResult, CurrentUser } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';
import { createMemoryHistory } from '../testing/memory-history.ts';
import { App, type AppServices, signOut, startSession, switchRole } from './app.tsx';
import type { BrowserEnv } from './browser.ts';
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

function setup({
  path = '/',
  me = ok(USER),
  layouts = {},
  hint,
  reloadOnce = true,
}: {
  path?: string;
  me?: ApiResult<CurrentUser>;
  layouts?: Partial<LayoutLoaders>;
  hint?: Role;
  reloadOnce?: boolean;
} = {}) {
  layoutProps = undefined;
  const session = createSessionStore();
  const history = createMemoryHistory(path);
  const api = {
    me: vi.fn(async () => me),
    login: vi.fn(async () => ok(USER)),
    logout: vi.fn(async (): Promise<ApiResult<null>> => ok(null)),
    changePassword: vi.fn(async () => ok(USER)),
    reauth: vi.fn(async () => ok(USER)),
    switchRole: vi.fn(async (role: Role) => ok({ ...USER, activeRole: role })),
  } satisfies Api;
  const env = {
    replace: vi.fn(),
    reload: vi.fn(),
    broadcast: vi.fn(),
    rememberRole: vi.fn(),
    forgetRole: vi.fn(),
    lastRole: vi.fn(() => hint),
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
  const services: AppServices = {
    session,
    history,
    api,
    env,
    layouts: loaders,
    wait: async () => undefined,
  };
  const start = async () => {
    await act(async () => {
      await startSession(services);
    });
  };
  render(<App services={services} />);
  return { services, session, history, api, env, loaders, start };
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
  it('reloads once when the layout fails to load (S7)', async () => {
    const { start, env } = setup({
      layouts: { parent: vi.fn(async () => Promise.reject(new Error('chunk'))) },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await start();
    await screen.findByText((_, element) => element?.getAttribute('aria-busy') === 'true');
    expect(env.reloadOnce).toHaveBeenCalledOnce();
    expect(screen.queryByRole('heading', { name: strings.errorScreen.title })).toBeNull();
  });

  it('shows the error screen when the reload did not help, and reloads on retry', async () => {
    const { start, env } = setup({
      reloadOnce: false,
      layouts: { parent: vi.fn(async () => Promise.reject(new Error('chunk'))) },
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await start();
    expect(await screen.findByRole('heading', { name: strings.errorScreen.title })).toBeTruthy();
    await press(strings.errors.retry);
    expect(env.reload).toHaveBeenCalledOnce();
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

  it('treats a 401 as signed out, without routing in-app meanwhile', async () => {
    const { services, start, api, env, session } = setup();
    await start();
    api.logout.mockImplementation(async () => {
      session.signal('unauthenticated');
      return problem(401, 'unauthenticated');
    });
    void signOut(services);
    await vi.waitFor(() => expect(env.replace).toHaveBeenCalledWith('/login'));
    expect(session.get().status).toBe('signedIn');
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
      [problem(429, 'too_many_attempts'), { text: strings.errors.tooManyAttempts }],
      [problem(500, 'internal_error'), { text: strings.errors.unexpected, requestId: REF }],
    ];
    for (const [answer, message] of cases) {
      api.switchRole.mockResolvedValueOnce(answer);
      expect(await switchRole(services, 'teacher')).toEqual(message);
    }
    expect(env.replace).not.toHaveBeenCalled();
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
