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
import type { SignInStepModule, SignInStepProps } from '../features/auth/sign-in-step.ts';
import type { RoleLayoutProps, ShellMessage } from '../features/shell/types.ts';
import type { Api, ApiFailure, CurrentUser, PendingStep } from '../platform/api/client.ts';
import { strings } from '../platform/i18n/strings.ts';
import { ChunkLoadError } from '../platform/pwa/chunk.ts';
import type { InstallStore } from '../platform/pwa/install.ts';
import type { Push } from '../platform/pwa/push.ts';
import type { PwaUpdates } from '../platform/pwa/register.ts';
import { RouterProvider, usePath } from '../platform/router/react.tsx';
import type { RouterHistory } from '../platform/router/router.ts';
import { type ReportArea, sendErrorReport, setReportArea } from '../platform/telemetry/report.ts';
import { ErrorScreen } from '../ui/error-screen.tsx';
import { Skeleton } from '../ui/skeleton.tsx';
import { ToastProvider, useToast } from '../ui/toast.tsx';
import type { BrowserEnv } from './browser.ts';
import { type LayoutLoaders, loadSignInStep } from './role-layouts.ts';
import { HOME_PATH, LOGIN_PATH, requiredPath, type SessionStore } from './session.ts';

export interface AppServices {
  readonly history: RouterHistory;
  readonly session: SessionStore;
  readonly api: Api;
  readonly env: BrowserEnv;
  readonly layouts: LayoutLoaders;
  /** The service worker's updates and cached code (plan P3.3). */
  readonly pwa: PwaUpdates;
  /** The install guidance (design §5.4). */
  readonly install: InstallStore;
  /** The notifications on this phone (T3.2). */
  readonly push: Push;
  /** The auth screens' wait before a silent retry; replaced in tests. */
  readonly wait?: Wait;
  /** The admin second-factor step's loader (T0.7b); replaced in tests. */
  readonly signInStep?: () => Promise<SignInStepModule>;
}

/** The page is being replaced: the action never settles, so its control stays busy. */
const leavingPage = (): Promise<never> => new Promise<never>(() => undefined);

function signedIn(services: AppServices, user: CurrentUser): void {
  services.session.set({ status: 'signedIn', user });
  services.env.rememberRole(user.activeRole);
  // At every start and after a new password, which made the server forget the phone (D-144).
  if (!user.mustChangePassword) services.push.refresh();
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
    const { failure } = result;
    const closed = failure.kind === 'problem' && failure.code === 'service_unavailable';
    session.set({
      status: 'failed',
      requestId: failure.kind === 'problem' && !closed ? failure.requestId : undefined,
      offline: failure.kind === 'network',
      closed,
    });
  }
}

/** The message after a failed session action that has no specific one. */
function failureMessage(failure: ApiFailure): ShellMessage {
  if (failure.kind === 'network') return { text: strings.errors.offline };
  switch (failure.code) {
    case 'service_busy':
      return { text: strings.errors.busy };
    case 'service_unavailable':
      return { text: strings.errors.closed };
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
  const { api, session, env, pwa, push } = services;
  session.setLeaving(true);
  // While the session still lives: nothing of this person reaches the phone afterwards.
  await push.forget();
  const result = await api.logout();
  const ended =
    result.ok || (result.failure.kind === 'problem' && result.failure.code === 'unauthenticated');
  if (ended) {
    // Nothing personal stays rendered while the page is replaced (a back/forward cache snapshot).
    session.set({ status: 'leaving' });
    env.forgetRole();
    env.broadcast();
    // The next person on a shared phone does not inherit this role's cached code.
    await pwa.forgetRoleChunks();
    env.replace(LOGIN_PATH);
    return leavingPage();
  }
  session.setLeaving(false);
  push.refresh();
  const { failure } = result;
  if (
    failure.kind === 'problem' &&
    (failure.code === 'service_busy' || failure.code === 'service_unavailable')
  ) {
    return failureMessage(failure);
  }
  const { requestId } = failureMessage(failure);
  return { text: strings.shell.signOutFailed, requestId };
}

/**
 * The second-factor step ended without a session (T0.7b): it died, or «إلغاء». The login form
 * shows, and the step's cached code goes, as at sign-out (plan finding 10). On «إلغاء» the store
 * changes first, then the step is ended on the server; a failure there needs nothing, since the
 * step expires on its own.
 */
async function endStep(
  services: AppServices,
  notice: string | undefined,
  cancelled: boolean,
): Promise<void> {
  services.session.set({ status: 'signedOut', notice });
  if (cancelled) await services.api.logout();
  await services.pwa.forgetRoleChunks();
}

/** Switches the active role, then reloads into it (design §4, V6); other tabs reload too. */
export async function switchRole(services: AppServices, role: Role): Promise<ShellMessage> {
  const { api, env, session } = services;
  const result = await api.switchRole(role);
  if (result.ok) {
    session.setLeaving(true);
    session.set({ status: 'leaving' });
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
 * After a chunk failed to download: one reload fetches the current version after a deploy (S7),
 * but only online (offline, a reload lands on the browser's own error page) and only once.
 */
export const reloadForChunk = (env: BrowserEnv): boolean => env.online() && env.reloadOnce();

/** `caught`: an error arrived and its handling is being decided; nothing is shown meanwhile. */
type BoundaryState = { readonly state: 'ok' | 'caught' | 'reloading' | 'failed' };

/**
 * A role layout that failed. A chunk that failed to load gets the one reload. If this page already
 * is that reload, or the error is anything else (offline, or a bug in a screen), the error screen
 * shows, so nothing can loop, and it never flashes before a reload.
 */
class LayoutBoundary extends Component<BoundaryProps, BoundaryState> {
  override state: BoundaryState = { state: 'ok' };

  static getDerivedStateFromError(): BoundaryState {
    return { state: 'caught' };
  }

  override componentDidCatch(error: unknown): void {
    sendErrorReport(error instanceof ChunkLoadError ? 'chunk' : 'render', error);
    const reloading = error instanceof ChunkLoadError && reloadForChunk(this.props.env);
    this.setState({ state: reloading ? 'reloading' : 'failed' });
  }

  override render(): ReactNode {
    const { state } = this.state;
    if (state === 'ok') return this.props.children;
    if (state === 'failed') return <ErrorScreen onRetry={this.props.env.reload} />;
    return <Skeleton />;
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
          api={services.api}
          onSignOut={() => signOut(services)}
          onSwitchRole={(next) => switchRole(services, next)}
          onLoaded={env.clearReloadMarker}
          onChunkFailure={() => reloadForChunk(env)}
          holdUpdates={services.pwa.hold}
          install={services.install}
          push={services.push}
        />
      </Suspense>
    </LayoutBoundary>
  );
}

function StepView({
  services,
  step,
}: {
  readonly services: AppServices;
  readonly step: PendingStep;
}) {
  const { env, api, wait } = services;
  const load = services.signInStep ?? loadSignInStep;
  const Step: ComponentType<SignInStepProps> = useMemo(() => lazy(load), [load]);
  // A request or a passkey sheet still in flight when the step ended (a cancel, a dead step) must
  // not act on a later state: each event applies only while this same step is current (P2 review).
  const current = (): boolean => {
    const now = services.session.get();
    return now.status === 'step' && now.step === step;
  };
  const late = (): void => {
    // A factor accepted after a cancel may have opened a session the user turned down: end it,
    // unless the user has since moved on (a new login must not be signed out).
    if (services.session.get().status === 'signedOut') void services.api.logout();
  };
  return (
    <LayoutBoundary env={env}>
      <Suspense fallback={<Skeleton />}>
        <Step
          api={api}
          step={step}
          onSignedIn={(user) => (current() ? signedIn(services, user) : late())}
          onEnded={(notice) => {
            if (current()) void endStep(services, notice, false);
          }}
          onCancel={() => {
            if (current()) void endStep(services, undefined, true);
          }}
          {...(wait === undefined ? {} : { wait })}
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

  // A new version is waiting: say so once; it takes over at the next navigation (V8).
  const { pwa } = services;
  const updateReady = useSyncExternalStore(pwa.subscribe, pwa.pending);
  useEffect(() => {
    if (updateReady) toast(strings.pwa.updateReady);
  }, [updateReady, toast]);

  // Which screen family an error report names (D-109): never a path or an ID.
  const area: ReportArea =
    session.status === 'signedOut'
      ? 'login'
      : session.status === 'step'
        ? 'step'
        : session.status === 'signedIn'
          ? session.user.mustChangePassword
            ? 'login'
            : session.user.activeRole
          : 'start';
  useEffect(() => setReportArea(area), [area]);

  switch (session.status) {
    case 'loading':
      return <Skeleton />;
    case 'leaving':
      return <div aria-busy="true" className="min-h-dvh" />;
    case 'failed':
      return (
        <ErrorScreen
          onRetry={() => void startSession(services)}
          requestId={session.requestId}
          closed={session.closed}
        />
      );
    case 'signedOut':
      return (
        <LoginScreen
          api={api}
          install={services.install}
          notice={session.notice}
          onSignedIn={(user) => signedIn(services, user)}
          onStep={(step) => store.set({ status: 'step', step })}
          {...(wait === undefined ? {} : { wait })}
        />
      );
    case 'step':
      return <StepView services={services} step={session.step} />;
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
