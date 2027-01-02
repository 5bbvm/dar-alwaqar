// The role shell (T0.7 design §3, §4, §5.3, V5, V6, V10): the app bar, the tabs or the rail, and
// one page per destination. Each role's layout supplies its destinations; T0.7 shows an empty state
// on each, and the real screens arrive with their tickets.
import {
  Component,
  Fragment,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import { strings } from '../../platform/i18n/strings.ts';
import { ChunkLoadError, loadChunk } from '../../platform/pwa/chunk.ts';
import { INBOX_PATH } from '../../platform/pwa/constants.ts';
import { Link, usePath, useRouter } from '../../platform/router/react.tsx';
import { sendErrorReport } from '../../platform/telemetry/report.ts';
import { Button } from '../../ui/button.tsx';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Icon, type IconGlyph } from '../../ui/icon.tsx';
import {
  Award,
  Bell,
  BookOpen,
  CalendarDays,
  ChartColumn,
  ChevronDown,
  ClipboardCheck,
  Ellipsis,
  House,
  LayoutGrid,
  Megaphone,
  Phone,
  Settings,
  User,
  Users,
} from '../../ui/icons.ts';
import { InlineAlert } from '../../ui/inline-alert.tsx';
import { InstallCard } from './install-card.tsx';
import type { RoleLayoutProps } from './types.ts';

/**
 * Every destination icon, named here so they all travel in the shell's chunk instead of one tiny
 * chunk per icon shared between roles (review of 55463b2).
 */
const DESTINATION_ICONS = {
  home: House,
  record: BookOpen,
  results: Award,
  contact: Phone,
  sessions: CalendarDays,
  exams: ClipboardCheck,
  sections: LayoutGrid,
  people: Users,
  reports: ChartColumn,
  announcements: Megaphone,
  settings: Settings,
} as const satisfies Record<string, IconGlyph>;

export type DestinationIcon = keyof typeof DESTINATION_ICONS;

/** The sheets and the Dialog behind them load on the first open (D-101 item 1). */
const loadSheets = () => loadChunk(() => import('./sheets.tsx'));

/** Fresh lazy components per attempt: a failed lazy keeps its error, so a retry needs new ones. */
function useSheets(attempt: number) {
  // biome-ignore lint/correctness/useExhaustiveDependencies: each attempt makes new components.
  return useMemo(
    () => ({
      Account: lazy(() => loadSheets().then((module) => ({ default: module.AccountSheet }))),
      Role: lazy(() => loadSheets().then((module) => ({ default: module.RoleSheet }))),
    }),
    [attempt],
  );
}

/** The panel shown when a sheet failed to load; focus moves to its retry button. */
function SheetLoadError({
  onRetry,
  onDismiss,
}: {
  readonly onRetry: () => void;
  readonly onDismiss: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    panelRef.current?.querySelector('button')?.focus();
  }, []);
  return (
    <div
      ref={panelRef}
      className="fixed inset-x-4 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-50 flex flex-col gap-2 rounded-card bg-surface-raised p-3 shadow-card lg:bottom-8"
    >
      <InlineAlert tone="error">
        {strings.errorScreen.title}
        <span className="block">{strings.errorScreen.body}</span>
      </InlineAlert>
      <div className="flex gap-2">
        <Button onClick={onRetry}>{strings.errors.retry}</Button>
        <Button variant="secondary" onClick={onDismiss}>
          {strings.shell.cancel}
        </Button>
      </div>
    </div>
  );
}

/**
 * A sheet that failed to load. A chunk that failed to download while online is most likely gone
 * after a deploy, so the app reloads once (S7); otherwise (offline, or already that reload) a
 * message offers a retry in place. Nothing shows while the choice is made.
 */
class SheetBoundary extends Component<
  {
    readonly onChunkFailure: () => boolean;
    readonly onRetry: () => void;
    readonly onDismiss: () => void;
    readonly children: ReactNode;
  },
  { readonly state: 'ok' | 'caught' | 'failed' }
> {
  override state: { readonly state: 'ok' | 'caught' | 'failed' } = { state: 'ok' };

  static getDerivedStateFromError() {
    return { state: 'caught' as const };
  }

  override componentDidCatch(error: unknown): void {
    sendErrorReport(error instanceof ChunkLoadError ? 'chunk' : 'render', error);
    const reloading = error instanceof ChunkLoadError && this.props.onChunkFailure();
    if (!reloading) this.setState({ state: 'failed' });
  }

  override render(): ReactNode {
    const { state } = this.state;
    if (state === 'ok') return this.props.children;
    if (state === 'caught') return null;
    return <SheetLoadError onRetry={this.props.onRetry} onDismiss={this.props.onDismiss} />;
  }
}

export interface Destination {
  readonly path: string;
  readonly label: string;
  readonly icon: DestinationIcon;
  /** The page's content; in T0.7 an empty state line. */
  readonly empty: string;
  /** The destination's page also answers every address below its path, such as one person's page. */
  readonly nested?: boolean;
  /** Where the addresses of its other pages begin, when that is not its own path: the home's is '/' (T2.2). */
  readonly below?: string;
}

/** A destination's real page. */
export interface ShellPage {
  readonly content: ReactNode;
  /** The page renders its own heading and focuses it; otherwise the shell shows the label. */
  readonly ownTitle?: boolean;
}

export interface RoleShellProps extends RoleLayoutProps {
  /** Every destination of the role, the home ('/') first. */
  readonly destinations: readonly Destination[];
  /**
   * How wide screens navigate: a rail at the start side (admin, design §3), or a slim row of tabs
   * above a centred column (the other roles, V5).
   */
  readonly wide: 'rail' | 'tabs';
  /** On phones, how many destinations get a tab before «المزيد» holds the rest (admin: 3). */
  readonly phoneTabs?: number;
  /**
   * The bell's page content and its dot, when the role has one (admin: the security notices,
   * T0.7b). The shell holds no role's code: the layout passes it in.
   */
  readonly inbox?: { readonly unseen: boolean; readonly content: ReactNode };
  /** The destinations that have a page, by path; the others show their empty state. */
  readonly pages?: Readonly<Record<string, ShellPage>>;
}

export { INBOX_PATH } from '../../platform/pwa/constants.ts';
export const MORE_PATH = '/more';

const TAB_LINK =
  'flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-sm text-ink-muted aria-[current=page]:font-semibold aria-[current=page]:text-primary';

function TabLink({
  to,
  label,
  icon,
  current,
}: {
  readonly to: string;
  readonly label: string;
  readonly icon: IconGlyph;
  readonly current: boolean;
}) {
  return (
    <Link to={to} aria-current={current ? 'page' : undefined} className={TAB_LINK}>
      <Icon icon={icon} />
      <span>{label}</span>
    </Link>
  );
}

function initialOf(name: string | null): string | null {
  const first = name === null ? undefined : Array.from(name.trim())[0];
  return first ?? null;
}

/** The title is null when the page renders its own. */
type Page = { readonly title: string | null; readonly body: ReactNode };

const holds = (destination: Destination, path: string): boolean =>
  destination.path === path ||
  (destination.nested === true && path.startsWith(`${destination.path}/`)) ||
  (destination.below !== undefined && path.startsWith(`${destination.below}/`));

export function RoleShell({
  user,
  onSignOut,
  onSwitchRole,
  onLoaded,
  onChunkFailure,
  install,
  destinations,
  wide,
  phoneTabs = destinations.length,
  inbox,
  pages,
}: RoleShellProps) {
  const path = usePath();
  const history = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const accountRef = useRef<HTMLButtonElement>(null);
  const roleRef = useRef<HTMLButtonElement>(null);
  const unseenId = useId();
  const [sheet, setSheet] = useState<'account' | 'role' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const sheets = useSheets(attempt);

  useEffect(() => {
    onLoaded();
  }, [onLoaded]);

  const overflow = destinations.length > phoneTabs ? destinations.slice(phoneTabs) : [];
  const phone = overflow.length > 0 ? destinations.slice(0, phoneTabs) : destinations;
  const current = destinations.find((destination) => holds(destination, path));
  const known = current !== undefined || path === INBOX_PATH || path === MORE_PATH;

  // An unknown address inside the app is the role's home.
  useEffect(() => {
    if (!known) history.replace('/');
  }, [known, history]);
  // On each page change, focus moves to the page heading for screen readers (design §7).
  // biome-ignore lint/correctness/useExhaustiveDependencies: the path change is the trigger.
  useEffect(() => {
    headingRef.current?.focus();
  }, [path]);

  const shown = current ?? destinations[0];
  const content = pages?.[shown?.path ?? '/'];
  const page: Page =
    path === INBOX_PATH
      ? {
          title: strings.shell.notifications,
          body: inbox?.content ?? (
            <EmptyState icon={Bell}>{strings.shell.notificationsEmpty}</EmptyState>
          ),
        }
      : path === MORE_PATH
        ? {
            title: strings.shell.more,
            body: (
              <ul className="flex flex-col">
                {overflow.map((destination) => (
                  <li key={destination.path}>
                    <Link
                      to={destination.path}
                      className="flex min-h-11 items-center gap-3 border-b border-line py-2 text-base"
                    >
                      <Icon icon={DESTINATION_ICONS[destination.icon]} />
                      {destination.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ),
          }
        : {
            title: content?.ownTitle === true ? null : (shown?.label ?? ''),
            body: (
              <>
                {path === '/' ? <InstallCard install={install} /> : null}
                {/* Two pages may be of one component: without a key, the first would stay under the second's address. */}
                <Fragment key={shown?.path}>
                  {content?.content ?? (
                    <EmptyState icon={DESTINATION_ICONS[shown?.icon ?? 'home']}>
                      {shown?.empty}
                    </EmptyState>
                  )}
                </Fragment>
              </>
            ),
          };

  const closeSheet = (trigger: HTMLButtonElement | null) => () => {
    setSheet(null);
    trigger?.focus();
  };
  const initial = initialOf(user.fullName);
  const roleLabel = strings.roles[user.activeRole];
  const moreCurrent = path === MORE_PATH || overflow.some((d) => holds(d, path));

  return (
    <div className="flex min-h-dvh">
      {wide === 'rail' ? (
        <nav
          aria-label={strings.shell.navigation}
          className="sticky top-0 hidden h-dvh w-56 shrink-0 flex-col gap-1 border-e border-line bg-surface-raised p-3 lg:flex"
        >
          <p className="px-3 py-4 text-lg font-semibold">{strings.appName}</p>
          {destinations.map((destination) => (
            <Link
              key={destination.path}
              to={destination.path}
              aria-current={holds(destination, path) ? 'page' : undefined}
              className="flex min-h-11 items-center gap-3 rounded-card px-3 text-base text-ink-muted aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:text-primary"
            >
              <Icon icon={DESTINATION_ICONS[destination.icon]} />
              {destination.label}
            </Link>
          ))}
        </nav>
      ) : null}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 border-b border-line bg-surface-raised pt-[env(safe-area-inset-top)]">
          <div
            className={`mx-auto flex min-h-14 w-full items-center gap-2 px-4 ${wide === 'rail' ? 'max-w-300' : 'max-w-160'}`}
          >
            <p className={`flex-1 text-lg font-semibold ${wide === 'rail' ? 'lg:invisible' : ''}`}>
              {strings.appName}
            </p>
            {user.roles.length > 1 ? (
              <button
                ref={roleRef}
                type="button"
                aria-label={`${roleLabel}، ${strings.shell.changeRole}`}
                aria-haspopup="dialog"
                aria-expanded={sheet === 'role'}
                onClick={() => setSheet('role')}
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line-strong px-3 text-sm"
              >
                {roleLabel}
                <Icon icon={ChevronDown} size={16} />
              </button>
            ) : (
              <span className="rounded-full border border-line px-3 py-1 text-sm text-ink-muted">
                {roleLabel}
              </span>
            )}
            <Link
              to={INBOX_PATH}
              aria-label={strings.shell.notifications}
              // The dot's words are the link's description: aria-label hides its contents (P3 review).
              aria-describedby={inbox?.unseen ? unseenId : undefined}
              aria-current={path === INBOX_PATH ? 'page' : undefined}
              className="relative inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-muted aria-[current=page]:text-primary"
            >
              <Icon icon={Bell} />
              {inbox?.unseen ? (
                <>
                  <span
                    aria-hidden="true"
                    className="absolute top-2 end-2 size-2.5 rounded-full bg-danger ring-2 ring-surface-raised"
                  />
                  <span id={unseenId} className="sr-only">
                    {strings.shell.newNotifications}
                  </span>
                </>
              ) : null}
            </Link>
            <button
              ref={accountRef}
              type="button"
              aria-label={strings.shell.account}
              aria-haspopup="dialog"
              aria-expanded={sheet === 'account'}
              onClick={() => setSheet('account')}
              className="inline-flex size-11 items-center justify-center rounded-full bg-primary text-base font-semibold text-primary-ink"
            >
              {initial === null ? <Icon icon={User} /> : <span aria-hidden="true">{initial}</span>}
            </button>
          </div>
          {wide === 'tabs' ? (
            <nav
              aria-label={strings.shell.navigation}
              className="mx-auto hidden w-full max-w-160 px-4 lg:flex"
            >
              {destinations.map((destination) => (
                <TabLink
                  key={destination.path}
                  to={destination.path}
                  label={destination.label}
                  icon={DESTINATION_ICONS[destination.icon]}
                  current={holds(destination, path)}
                />
              ))}
            </nav>
          ) : null}
        </header>
        <main
          className={`mx-auto w-full flex-1 px-4 pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8 ${wide === 'rail' ? 'max-w-300' : 'max-w-160'}`}
        >
          {page.title === null ? null : (
            <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
              {page.title}
            </h1>
          )}
          {page.body}
        </main>
        <nav
          aria-label={strings.shell.navigation}
          className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface-raised pb-[env(safe-area-inset-bottom)] lg:hidden"
        >
          {phone.map((destination) => (
            <TabLink
              key={destination.path}
              to={destination.path}
              label={destination.label}
              icon={DESTINATION_ICONS[destination.icon]}
              current={holds(destination, path)}
            />
          ))}
          {overflow.length > 0 ? (
            <TabLink
              to={MORE_PATH}
              label={strings.shell.more}
              icon={Ellipsis}
              current={moreCurrent}
            />
          ) : null}
        </nav>
      </div>
      <SheetBoundary
        key={attempt}
        onChunkFailure={onChunkFailure}
        onRetry={() => setAttempt((value) => value + 1)}
        onDismiss={() => {
          // A new attempt resets the boundary, so the panel goes and the next open loads again;
          // focus returns to the control that opened the sheet.
          const trigger = sheet === 'role' ? roleRef.current : accountRef.current;
          setSheet(null);
          setAttempt((value) => value + 1);
          trigger?.focus();
        }}
      >
        <Suspense fallback={null}>
          {sheet === 'account' ? (
            <sheets.Account
              user={user}
              onSignOut={onSignOut}
              onClose={closeSheet(accountRef.current)}
            />
          ) : null}
          {sheet === 'role' ? (
            <sheets.Role
              user={user}
              onSwitchRole={onSwitchRole}
              onClose={closeSheet(roleRef.current)}
            />
          ) : null}
        </Suspense>
      </SheetBoundary>
    </div>
  );
}
