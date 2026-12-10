import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { CurrentUser } from '../../platform/api/client.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import AdminLayout from '../../roles/admin/layout.tsx';
import ParentLayout from '../../roles/parent/layout.tsx';
import StudentLayout from '../../roles/student/layout.tsx';
import TeacherLayout from '../../roles/teacher/layout.tsx';
import { createMemoryHistory } from '../../testing/memory-history.ts';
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
  { path = '/', user = {} }: { path?: string; user?: Partial<CurrentUser> } = {},
) {
  const history = createMemoryHistory(path);
  const onSignOut = vi.fn(never);
  const onSwitchRole = vi.fn(never);
  const onLoaded = vi.fn();
  render(
    <RouterProvider history={history}>
      <Layout
        user={{ ...USER, ...user }}
        onSignOut={onSignOut}
        onSwitchRole={onSwitchRole}
        onLoaded={onLoaded}
      />
    </RouterProvider>,
  );
  return { history, onSignOut, onSwitchRole, onLoaded };
}

const navs = () => screen.getAllByRole('navigation', { name: strings.shell.navigation });
const bottomNav = () => navs().at(-1) as HTMLElement;
const heading = () => screen.getByRole('heading', { level: 1 });
const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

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

  it('opens the teacher on today’s sessions', () => {
    setup(TeacherLayout, { user: { activeRole: 'teacher' } });
    expect(heading().textContent).toBe(strings.tabs.sessions);
    expect(screen.getByText(strings.empty.teacherSessions)).toBeTruthy();
  });

  it('opens the inbox from the bell', async () => {
    const { history } = setup(ParentLayout);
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
  it('has a rail with all seven destinations', () => {
    setup(AdminLayout, { user: { activeRole: 'admin', roles: ['admin'] } });
    expect(within(navs()[0] as HTMLElement).getAllByRole('link')).toHaveLength(7);
  });

  it('gives phones three tabs and «المزيد», which lists the rest', async () => {
    const { history } = setup(AdminLayout, { user: { activeRole: 'admin', roles: ['admin'] } });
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
