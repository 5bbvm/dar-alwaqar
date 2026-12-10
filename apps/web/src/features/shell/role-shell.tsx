// The role shell (T0.7 design §3, §4, §5.3, V5, V6, V10): the app bar, the tabs or the rail, and
// one page per destination. Each role's layout supplies its destinations; T0.7 shows an empty state
// on each, and the real screens arrive with their tickets.
import { lazy, type ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { strings } from '../../platform/i18n/strings.ts';
import { Link, usePath, useRouter } from '../../platform/router/react.tsx';
import { EmptyState } from '../../ui/empty-state.tsx';
import { Icon, type IconGlyph } from '../../ui/icon.tsx';
import { Bell, ChevronDown, Ellipsis, User } from '../../ui/icons.ts';
import type { RoleLayoutProps } from './types.ts';

// The sheets and the Dialog behind them load on the first open (D-101 item 1).
const AccountSheet = lazy(() =>
  import('./sheets.tsx').then((module) => ({ default: module.AccountSheet })),
);
const RoleSheet = lazy(() =>
  import('./sheets.tsx').then((module) => ({ default: module.RoleSheet })),
);

export interface Destination {
  readonly path: string;
  readonly label: string;
  readonly icon: IconGlyph;
  /** The page's content; in T0.7 an empty state line. */
  readonly empty: string;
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
}

export const INBOX_PATH = '/inbox';
export const MORE_PATH = '/more';

const TAB_LINK =
  'flex min-h-11 min-w-11 flex-1 flex-col items-center justify-center gap-0.5 px-1 text-xs text-ink-muted aria-[current=page]:font-semibold aria-[current=page]:text-primary';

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

type Page = { readonly title: string; readonly body: ReactNode };

export function RoleShell({
  user,
  onSignOut,
  onSwitchRole,
  onLoaded,
  destinations,
  wide,
  phoneTabs = destinations.length,
}: RoleShellProps) {
  const path = usePath();
  const history = useRouter();
  const headingRef = useRef<HTMLHeadingElement>(null);
  const accountRef = useRef<HTMLButtonElement>(null);
  const roleRef = useRef<HTMLButtonElement>(null);
  const [sheet, setSheet] = useState<'account' | 'role' | null>(null);

  useEffect(() => {
    onLoaded();
  }, [onLoaded]);

  const overflow = destinations.length > phoneTabs ? destinations.slice(phoneTabs) : [];
  const phone = overflow.length > 0 ? destinations.slice(0, phoneTabs) : destinations;
  const current = destinations.find((destination) => destination.path === path);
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

  const page: Page =
    path === INBOX_PATH
      ? {
          title: strings.shell.notifications,
          body: <EmptyState icon={Bell}>{strings.shell.notificationsEmpty}</EmptyState>,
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
                      <Icon icon={destination.icon} />
                      {destination.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ),
          }
        : {
            title: (current ?? destinations[0])?.label ?? '',
            body: (
              <EmptyState icon={(current ?? destinations[0])?.icon ?? Bell}>
                {(current ?? destinations[0])?.empty}
              </EmptyState>
            ),
          };

  const closeSheet = (trigger: HTMLButtonElement | null) => () => {
    setSheet(null);
    trigger?.focus();
  };
  const initial = initialOf(user.fullName);
  const roleLabel = strings.roles[user.activeRole];
  const moreCurrent = path === MORE_PATH || overflow.some((d) => d.path === path);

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
              aria-current={destination.path === path ? 'page' : undefined}
              className="flex min-h-11 items-center gap-3 rounded-card px-3 text-base text-ink-muted aria-[current=page]:bg-surface aria-[current=page]:font-semibold aria-[current=page]:text-primary"
            >
              <Icon icon={destination.icon} />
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
                onClick={() => setSheet('role')}
                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line-strong px-3 text-sm"
              >
                <span className="sr-only">{strings.shell.changeRole}: </span>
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
              aria-current={path === INBOX_PATH ? 'page' : undefined}
              className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-full text-ink-muted aria-[current=page]:text-primary"
            >
              <Icon icon={Bell} />
            </Link>
            <button
              ref={accountRef}
              type="button"
              aria-label={strings.shell.account}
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
                  icon={destination.icon}
                  current={destination.path === path}
                />
              ))}
            </nav>
          ) : null}
        </header>
        <main
          className={`mx-auto w-full flex-1 px-4 pt-6 pb-[calc(5rem+env(safe-area-inset-bottom))] lg:pb-8 ${wide === 'rail' ? 'max-w-300' : 'max-w-160'}`}
        >
          <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
            {page.title}
          </h1>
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
              icon={destination.icon}
              current={destination.path === path}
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
      <Suspense fallback={null}>
        {sheet === 'account' ? (
          <AccountSheet
            user={user}
            onSignOut={onSignOut}
            onClose={closeSheet(accountRef.current)}
          />
        ) : null}
        {sheet === 'role' ? (
          <RoleSheet
            user={user}
            onSwitchRole={onSwitchRole}
            onClose={closeSheet(roleRef.current)}
          />
        ) : null}
      </Suspense>
    </div>
  );
}
