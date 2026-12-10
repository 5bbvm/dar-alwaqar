// The application root (T0.7 plan P2.2): the session gate. It decides which screen the session
// allows, keeps the address in step with it, and owns the session actions (sign-in, sign-out,
// role switch), so no screen or layout handles the session itself.
import type { Role } from '@dar-alwaqar/shared';
import {
  Component,
  type ComponentType,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useMemo,
  useSyncExternalStore,
} from 'react';
import { LoginScreen } from '../features/auth/login-screen.tsx';
import { PasswordChangeScreen } from '../features/auth/password-change-screen.tsx';
import type { Wait } from '../features/auth/request-flow.ts';
import type { RoleLayoutProps, ShellMessage } from '../features/shell/types.ts';
import type { Api, ApiFailure, CurrentUser } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';
import { RouterProvider, usePath } from '../platform/router/react.tsx';
import type { RouterHistory } from '../platform/router/router.ts';
import { ErrorScreen } from '../ui/error-screen.tsx';
import { Skeleton } from '../ui/skeleton.tsx';
import { ToastProvider, useToast } from '../ui/toast.tsx';
import type { BrowserEnv } from './browser.ts';
import type { LayoutLoaders } from './role-layouts.ts';
import { HOME_PATH, LOGIN_PATH, requiredPath, type SessionStore } from './session.ts';

export interface AppServices {
  readonly history: RouterHistory;
  readonly session: SessionStore;
  readonly api: Api;
  readonly env: BrowserEnv;
  readonly layouts: LayoutLoaders;
  /** The auth screens' wait before a silent retry; replaced in tests. */
  readonly wait?: Wait;
}

/** The page is being replaced: the action never settles, so its control stays busy. */
const leavingPage = (): Promise<never> => new Promise<never>(() => undefined);

function signedIn(services: AppServices, user: CurrentUser): void {
  services.session.set({ status: 'signedIn', user });
  services.env.rememberRole(user.activeRole);
}

/**
 * The first GET /me, started by the entry before the first render. The last role's layout starts
 * loading at the same time, from the role hint (design V8; never admin, S9).
 */
export async function startSession(services: AppServices): Promise<void> {
  const { api, session, env, layouts } = services;
  const hint = env.lastRole();
  if (hint !== undefined) layouts[hint]().catch(() => undefined);
  session.set({ status: 'loading' });
  const result = await api.me();
  if (result.ok) {
    signedIn(services, result.data);
  } else if (result.failure.kind === 'problem' && result.failure.code === 'unauthenticated') {
    // Never signed in on this page: the login screen without the session-ended notice (S24).
    session.set({ status: 'signedOut', notice: undefined });
  } else {
    session.set({
      status: 'failed',
      requestId: result.failure.kind === 'problem' ? result.failure.requestId : undefined,
      offline: result.failure.kind === 'network',
    });
  }
}

/** The message after a failed session action that has no specific one. */
function failureMessage(failure: ApiFailure): ShellMessage {
  if (failure.kind === 'network') return { text: strings.errors.offline };
  switch (failure.code) {
    case 'service_busy':
      return { text: strings.errors.busy };
    case 'too_many_attempts':
      return { text: strings.errors.tooManyAttempts };
    default:
      return { text: strings.errors.unexpected, requestId: failure.requestId };
  }
}

/**
 * Signs out. A 401 means the session had already ended, which is the same result. On success the
 * role hint goes, the other tabs reload, and the page is replaced, so the back/forward cache cannot
 * show the previous user's page (design V6). On failure nothing pretends to sign out (S8).
 */
export async function signOut(services: AppServices): Promise<ShellMessage> {
  const { api, session, env } = services;
  session.setLeaving(true);
  const result = await api.logout();
  const ended =
    result.ok || (result.failure.kind === 'problem' && result.failure.code === 'unauthenticated');
  if (ended) {
    env.forgetRole();
    env.broadcast();
    env.replace(LOGIN_PATH);
    return leavingPage();
  }
  session.setLeaving(false);
  const { requestId } = failureMessage(result.failure);
  return { text: strings.shell.signOutFailed, requestId };
}

/** Switches the active role, then reloads into it (design §4, V6); other tabs reload too. */
export async function switchRole(services: AppServices, role: Role): Promise<ShellMessage> {
  const { api, env } = services;
  const result = await api.switchRole(role);
  if (result.ok) {
    env.rememberRole(result.data.activeRole);
    env.broadcast();
    env.replace(HOME_PATH);
    return leavingPage();
  }
  const { failure } = result;
  if (failure.kind === 'problem' && failure.code === 'forbidden') {
    return { text: strings.shell.roleSwitchDenied };
  }
  return failureMessage(failure);
}

interface BoundaryProps {
  readonly env: BrowserEnv;
  readonly children: ReactNode;
}

/**
 * A role layout that failed to load: one reload fetches the current version after a deploy (S7);
 * if this page already is that reload, the error screen shows.
 */
class LayoutBoundary extends Component<
  BoundaryProps,
  { readonly state: 'ok' | 'reloading' | 'failed' }
> {
  override state = { state: 'ok' as 'ok' | 'reloading' | 'failed' };

  static getDerivedStateFromError(): { state: 'reloading' } {
    return { state: 'reloading' };
  }

  override componentDidCatch(): void {
    this.setState({ state: this.props.env.reloadOnce() ? 'reloading' : 'failed' });
  }

  override render(): ReactNode {
    if (this.state.state === 'ok') return this.props.children;
    if (this.state.state === 'reloading') return <Skeleton />;
    return <ErrorScreen onRetry={this.props.env.reload} />;
  }
}

function RoleView({
  services,
  user,
}: {
  readonly services: AppServices;
  readonly user: CurrentUser;
}) {
  const role = user.activeRole;
  const { layouts, env } = services;
  const Layout: ComponentType<RoleLayoutProps> = useMemo(
    () => lazy(layouts[role]),
    [layouts, role],
  );
  return (
    <LayoutBoundary env={env}>
      <Suspense fallback={<Skeleton />}>
        <Layout
          user={user}
          onSignOut={() => signOut(services)}
          onSwitchRole={(next) => switchRole(services, next)}
          onLoaded={env.clearReloadMarker}
        />
      </Suspense>
    </LayoutBoundary>
  );
}

function Gate({ services }: { readonly services: AppServices }) {
  const { session: store, history, api, wait } = services;
  const session = useSyncExternalStore(store.subscribe, store.get);
  const path = usePath();
  const toast = useToast();
  const target = requiredPath(session, path);

  useEffect(() => {
    if (target !== null) history.replace(target);
  }, [target, history]);

  switch (session.status) {
    case 'loading':
      return <Skeleton />;
    case 'failed':
      return (
        <ErrorScreen onRetry={() => void startSession(services)} requestId={session.requestId} />
      );
    case 'signedOut':
      return (
        <LoginScreen
          api={api}
          notice={session.notice}
          onSignedIn={(user) => signedIn(services, user)}
          {...(wait === undefined ? {} : { wait })}
        />
      );
    case 'signedIn':
      if (session.user.mustChangePassword) {
        return (
          <PasswordChangeScreen
            api={api}
            onChanged={(user) => {
              signedIn(services, user);
              toast(strings.passwordChange.done);
            }}
            onSignOut={() => signOut(services)}
            {...(wait === undefined ? {} : { wait })}
          />
        );
      }
      return <RoleView services={services} user={session.user} />;
  }
}

export function App({ services }: { readonly services: AppServices }) {
  return (
    <RouterProvider history={services.history}>
      <ToastProvider>
        <Gate services={services} />
      </ToastProvider>
    </RouterProvider>
  );
}
