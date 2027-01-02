import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import AdminLayout from '../../roles/admin/layout.tsx';
import ParentLayout from '../../roles/parent/layout.tsx';
import StudentLayout from '../../roles/student/layout.tsx';
import TeacherLayout from '../../roles/teacher/layout.tsx';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { createMemoryHistory } from '../../testing/memory-history.ts';
import { type Destination, RoleShell } from './role-shell.tsx';
import type { RoleLayoutProps, ShellMessage } from './types.ts';

const USER: CurrentUser = {
  personId: 'p'.repeat(32),
  fullName: 'مستخدم تجريبي',
  gender: null,
  activeRole: 'parent',
  roles: ['parent'],
  mustChangePassword: false,
};
const never = () => new Promise<ShellMessage>(() => undefined);

function setup(
  Layout: (props: RoleLayoutProps) => ReactNode,
  {
    path = '/',
    user = {},
    install = fakeInstall(),
  }: { path?: string; user?: Partial<CurrentUser>; install?: ReturnType<typeof fakeInstall> } = {},
) {
  const history = createMemoryHistory(path);
  const onSignOut = vi.fn(never);
  const onSwitchRole = vi.fn(never);
  const onLoaded = vi.fn();
  render(
    <RouterProvider history={history}>
      <Layout
        user={{ ...USER, ...user }}
        api={fakeApi()}
        onSignOut={onSignOut}
        onSwitchRole={onSwitchRole}
        onLoaded={onLoaded}
        onChunkFailure={() => false}
        holdUpdates={() => () => undefined}
        install={install}
      />
    </RouterProvider>,
  );
  return { history, onSignOut, onSwitchRole, onLoaded };
}

const label = strings.tabs;
const SEVEN: readonly Destination[] = [
  { path: '/', label: label.home, icon: 'home', empty: '' },
  { path: '/sections', label: label.sections, icon: 'sections', empty: '' },
  { path: '/people', label: label.people, icon: 'people', empty: '', nested: true },
  { path: '/exams', label: label.exams, icon: 'exams', empty: '' },
  { path: '/reports', label: label.reports, icon: 'reports', empty: strings.empty.reports },
  { path: '/announcements', label: label.announcements, icon: 'announcements', empty: '' },
  { path: '/settings', label: label.settings, icon: 'settings', empty: '' },
];
const SevenDestinations = (props: RoleLayoutProps) => (
  <RoleShell
    {...props}
    destinations={SEVEN}
    wide="rail"
    phoneTabs={3}
    pages={{
      '/people': { ownTitle: true, content: <h1>one person</h1> },
      '/settings': { content: <p>the settings</p> },
    }}
  />
);

const navs = () => screen.getAllByRole('navigation', { name: strings.shell.navigation });
const bottomNav = () => navs().at(-1) as HTMLElement;
const heading = () => screen.getByRole('heading', { level: 1 });
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

describe('the install card on the home page (design §5.4)', () => {
  const card = () => screen.queryByRole('region', { name: strings.install.title });

  it('shows on the role home, above its empty state', () => {
    setup(ParentLayout, { install: fakeInstall('manual') });
    expect(card()).not.toBeNull();
  });

  it('does not show on the other pages', async () => {
    const { history } = setup(ParentLayout, { install: fakeInstall('manual') });
    await act(async () => history.push('/record'));
    expect(card()).toBeNull();
  });
});

describe('RoleShell', () => {
  it('shows the parent tabs, the home first and current, with its empty state', () => {
    const { onLoaded } = setup(ParentLayout);
    const links = within(bottomNav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      strings.tabs.home,
      strings.tabs.record,
      strings.tabs.results,
      strings.tabs.contact,
    ]);
    expect(links[0]?.getAttribute('aria-current')).toBe('page');
    expect(heading().textContent).toBe(strings.tabs.home);
    expect(screen.getByText(strings.empty.parentHome)).toBeTruthy();
    expect(onLoaded).toHaveBeenCalledOnce();
  });

  it('moves between tabs and focuses each page heading (design §7)', async () => {
    const { history } = setup(ParentLayout);
    await click(within(bottomNav()).getByRole('link', { name: strings.tabs.results }));
    expect(history.path()).toBe('/results');
    expect(heading().textContent).toBe(strings.tabs.results);
    expect(document.activeElement).toBe(heading());
    expect(
      within(bottomNav())
        .getByRole('link', { name: strings.tabs.results })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('sends an unknown address to the role home', () => {
    const { history } = setup(StudentLayout, { path: '/sections' });
    expect(history.path()).toBe('/');
  });

  it('gives the student and the teacher their own tabs, above on wide screens too', () => {
    setup(StudentLayout, { user: { activeRole: 'student' } });
    expect(navs()).toHaveLength(2);
    expect(
      within(bottomNav())
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([strings.tabs.home, strings.tabs.results]);
    expect(screen.getByText(strings.empty.studentHome)).toBeTruthy();
  });

  it('opens the teacher on today’s sessions', async () => {
    setup(TeacherLayout, { user: { activeRole: 'teacher' } });
    expect(heading().textContent).toBe(strings.tabs.sessions);
    // The fake API is offline.
    expect(await screen.findByRole('button', { name: strings.errors.retry })).toBeTruthy();
  });

  it('opens the inbox from the bell', async () => {
    const { history } = setup(StudentLayout, { user: { activeRole: 'student' } });
    await click(screen.getByRole('link', { name: strings.shell.notifications }));
    expect(history.path()).toBe('/inbox');
    expect(heading().textContent).toBe(strings.shell.notifications);
    expect(screen.getByText(strings.shell.notificationsEmpty)).toBeTruthy();
  });

  it('shows the initial of the name on the account button', () => {
    setup(ParentLayout);
    expect(screen.getByRole('button', { name: strings.shell.account }).textContent).toBe('م');
  });

  it('shows an icon on the account button when there is no name', () => {
    setup(ParentLayout, { user: { fullName: null } });
    const button = screen.getByRole('button', { name: strings.shell.account });
    expect(button.textContent).toBe('');
    expect(button.querySelector('svg')).not.toBeNull();
  });

  it('shows the role as plain text when the user has one role', () => {
    setup(ParentLayout);
    expect(screen.queryByRole('button', { name: new RegExp(strings.shell.changeRole) })).toBeNull();
    expect(screen.getByText(strings.roles.parent)).toBeTruthy();
  });
});

describe('the admin navigation (design V10)', () => {
  it('has a rail with every destination', () => {
    setup(SevenDestinations);
    expect(within(navs()[0] as HTMLElement).getAllByRole('link')).toHaveLength(7);
  });

  it('gives a role with more destinations a tab for the rest, «المزيد»', async () => {
    const { history } = setup(SevenDestinations);
    const links = within(bottomNav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      strings.tabs.home,
      strings.tabs.sections,
      strings.tabs.people,
      strings.shell.more,
    ]);
    await click(within(bottomNav()).getByRole('link', { name: strings.shell.more }));
    expect(history.path()).toBe('/more');
    const main = screen.getByRole('main');
    expect(
      within(main)
        .getAllByRole('link')
        .map((link) => link.textContent),
    ).toEqual([
      strings.tabs.exams,
      strings.tabs.reports,
      strings.tabs.announcements,
      strings.tabs.settings,
    ]);
    await click(within(main).getByRole('link', { name: strings.tabs.reports }));
    expect(heading().textContent).toBe(strings.tabs.reports);
    expect(
      within(bottomNav())
        .getByRole('link', { name: strings.shell.more })
        .getAttribute('aria-current'),
    ).toBe('page');
  });

  it('shows a page in place of the empty state, and keeps the empty state elsewhere', async () => {
    const { history } = setup(SevenDestinations, { path: '/settings' });
    expect(screen.getByText('the settings')).toBeTruthy();
    expect(screen.getByRole('main').querySelector('svg')).toBeNull();
    await act(async () => history.push('/reports'));
    expect(screen.getByText(strings.empty.reports)).toBeTruthy();
  });

  it('answers addresses below a nested destination: its tab and its own heading', () => {
    const { history } = setup(SevenDestinations, { path: '/people/one' });
    expect(history.moves).toEqual([]);
    expect(heading().textContent).toBe('one person');
    const tab = within(bottomNav()).getByRole('link', { name: strings.tabs.people });
    expect(tab.getAttribute('aria-current')).toBe('page');
  });

  it.each(['/settings/more', '/peopleless', '/exams/1'])('sends %s home', (path) => {
    const { history } = setup(SevenDestinations, { path });
    expect(history.path()).toBe('/');
  });

  it('gives the admin four tabs and no «المزيد» until more is built (D-119)', () => {
    setup(AdminLayout, { user: { activeRole: 'admin', roles: ['admin'] } });
    const links = within(bottomNav()).getAllByRole('link');
    expect(links.map((link) => link.textContent)).toEqual([
      strings.tabs.home,
      strings.tabs.sections,
      strings.tabs.people,
      strings.tabs.settings,
    ]);
  });
});

describe('the account sheet', () => {
  const open = async () => {
    await click(screen.getByRole('button', { name: strings.shell.account }));
    return screen.findByRole('dialog');
  };

  it('opens on demand, without inline styles or scripts (plan S4)', async () => {
    setup(ParentLayout);
    expect(screen.queryByRole('dialog')).toBeNull();
    const dialog = await open();
    expect(within(dialog).getByText(strings.shell.account)).toBeTruthy();
    expect(within(dialog).getByText(USER.fullName as string)).toBeTruthy();
    expect(document.querySelectorAll('style, script')).toHaveLength(0);
  });

  it('asks before signing out, and signs out on confirmation', async () => {
    const { onSignOut } = setup(ParentLayout);
    const dialog = await open();
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    expect(within(dialog).getByText(strings.shell.signOutConfirm)).toBeTruthy();
    expect(within(dialog).getByText(strings.shell.signOutHint)).toBeTruthy();
    expect(onSignOut).not.toHaveBeenCalled();
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it('keeps the sheet open with the error when sign-out fails (S8)', async () => {
    const { onSignOut } = setup(ParentLayout);
    onSignOut.mockResolvedValueOnce({
      text: strings.shell.signOutFailed,
      requestId: 'q'.repeat(32),
    });
    const dialog = await open();
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    expect(within(dialog).getByRole('alert').textContent).toContain(strings.shell.signOutFailed);
    expect(within(dialog).getByText('q'.repeat(32))).toBeTruthy();
    await click(within(dialog).getByRole('button', { name: strings.shell.cancel }));
    expect(within(dialog).queryByRole('alert')).toBeNull();
    expect(within(dialog).getByText(strings.shell.account)).toBeTruthy();
  });

  it('closes on its close button and returns focus to the account button', async () => {
    setup(ParentLayout);
    const dialog = await open();
    await click(within(dialog).getByRole('button', { name: strings.shell.close }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: strings.shell.account }),
    );
  });

  it('stays open while sign-out runs, so its outcome is seen', async () => {
    setup(ParentLayout);
    const dialog = await open();
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    await click(within(dialog).getByRole('button', { name: strings.shell.signOut }));
    await click(within(dialog).getByRole('button', { name: strings.shell.close }));
    await act(async () => {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    });
    expect(screen.getByRole('dialog')).toBe(dialog);
  });

  it('marks the account button as opening a dialog, and whether it is open', async () => {
    setup(ParentLayout);
    const button = screen.getByRole('button', { name: strings.shell.account });
    expect(button.getAttribute('aria-haspopup')).toBe('dialog');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    await open();
    expect(button.getAttribute('aria-expanded')).toBe('true');
  });

  it('isolates the name’s direction from the text around it', async () => {
    setup(ParentLayout);
    const dialog = await open();
    expect(within(dialog).getByText(USER.fullName as string).tagName).toBe('BDI');
  });

  it('closes on Esc', async () => {
    setup(ParentLayout);
    const dialog = await open();
    await act(async () => {
      fireEvent.keyDown(dialog, { key: 'Escape' });
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the role sheet', () => {
  const TWO_ROLES = { roles: ['parent', 'teacher', 'student'] as CurrentUser['roles'] };

  it('lists the other roles and switches to the one picked', async () => {
    const { onSwitchRole } = setup(ParentLayout, { user: TWO_ROLES });
    await click(screen.getByRole('button', { name: new RegExp(strings.roles.parent) }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(strings.shell.switchTo)).toBeTruthy();
    const options = within(dialog)
      .getAllByRole('button')
      .filter((b) => b.textContent !== '');
    expect(options.map((option) => option.textContent)).toEqual([
      strings.roles.teacher,
      strings.roles.student,
    ]);
    await click(within(dialog).getByRole('button', { name: strings.roles.teacher }));
    expect(onSwitchRole).toHaveBeenCalledWith('teacher');
  });

  it('shows why a switch failed and lets the user pick again', async () => {
    const { onSwitchRole } = setup(ParentLayout, { user: TWO_ROLES });
    onSwitchRole.mockResolvedValueOnce({ text: strings.shell.roleSwitchDenied });
    await click(screen.getByRole('button', { name: new RegExp(strings.roles.parent) }));
    const dialog = await screen.findByRole('dialog');
    await click(within(dialog).getByRole('button', { name: strings.roles.teacher }));
    expect(within(dialog).getByRole('alert').textContent).toBe(strings.shell.roleSwitchDenied);
    await click(within(dialog).getByRole('button', { name: strings.roles.student }));
    expect(onSwitchRole).toHaveBeenLastCalledWith('student');
  });
});

describe('the admin layout audit (plan S1: no e2e reaches admin before T0.7b)', () => {
  const ADMIN: Partial<CurrentUser> = { activeRole: 'admin', roles: ['admin', 'teacher'] };

  it('has no axe violation in the shell, the «المزيد» page or the role sheet', async () => {
    const { history } = setup(AdminLayout, { user: ADMIN });
    // Rules that need a real layout engine are left to the e2e audit (P4).
    const options: axe.RunOptions = {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'] },
      rules: { 'color-contrast': { enabled: false } },
    };
    const audit = async () => (await axe.run(document.body, options)).violations.map((v) => v.id);
    expect(await audit()).toEqual([]);
    await act(async () => history.push('/more'));
    expect(await audit()).toEqual([]);
    await click(screen.getByRole('button', { name: new RegExp(strings.roles.admin) }));
    await screen.findByRole('dialog');
    expect(await audit()).toEqual([]);
  });

  it('gives every control a 44 px minimum target (D-063)', () => {
    setup(AdminLayout, { user: ADMIN });
    // happy-dom does not compute Tailwind's CSS, so the sizing classes are the evidence here; the
    // e2e audit measures the rendered boxes for the other roles (P4).
    const controls = [...document.querySelectorAll('a, button')];
    expect(controls.length).toBeGreaterThan(10);
    for (const control of controls) {
      const classes = control.getAttribute('class') ?? '';
      expect(classes, control.textContent ?? '').toMatch(/\b(min-h-11|size-11)\b/);
    }
  });

  it('names the role chip by its visible role first (WCAG 2.5.3)', () => {
    setup(AdminLayout, { user: ADMIN });
    const chip = screen.getByRole('button', { name: new RegExp(`^${strings.roles.admin}`) });
    expect(chip.getAttribute('aria-haspopup')).toBe('dialog');
  });
});
