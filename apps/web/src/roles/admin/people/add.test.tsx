// Adding people in the admin's layout, over the real API wrapper and a fake network (T1.3a): the questions
// before creating, the slip shown once, and every way out that must ask first. Synthetic people only.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ShellMessage } from '../../../features/shell/types.ts';
import { createApi } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import AdminLayout from '../layout.tsx';
import { ADD_PATH } from '../slip-guard.tsx';
import { peopleStrings } from './strings.ts';

const PASSWORD = 'abcd-efgh-jkmn';
const NAME = 'ولي أمر 1';
const OTHER = 'b'.repeat(32);
type Body = Record<string, unknown>;
type Network = (path: string, body: Body) => Response | Promise<Response>;

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const slip = (body: Body) =>
  Response.json(
    {
      personId: body['personId'],
      fullName: body['fullName'],
      loginCode: '48217360',
      temporaryPassword: PASSWORD,
      expiresAt: 0,
    },
    { status: 201 },
  );
const nobody = () => Response.json({ total: 0, awaitingFirstSignIn: 0, people: [] });
/** Creates whoever is asked for, and knows no one else. */
const willing: Network = (path, body) => {
  if (path === '/api/admin/accounts') return slip(body);
  if (path === '/api/admin/students')
    return Response.json({ personId: body['personId'], fullName: body['fullName'] });
  if (path.endsWith('/admins/members')) return Response.json({ admins: [] });
  if (path.endsWith('/sections')) return Response.json({ sections: [] });
  return path.endsWith('/same-name') ? Response.json({ people: [] }) : nobody();
};

function setup(network: Network = willing, path = '/people') {
  const sent: { path: string; body: Body }[] = [];
  let ended = false;
  const real = createApi(
    'https://app.example',
    () => {
      ended = true;
    },
    (async (request: Request) => {
      const text = await request.text();
      const body = text === '' ? {} : (JSON.parse(text) as Body);
      const { pathname } = new URL(request.url);
      sent.push({ path: pathname, body });
      return network(pathname, body);
    }) as typeof fetch,
  );
  const api = { ...fakeApi(), request: real.request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory(path);
  const release = vi.fn();
  const holdUpdates = vi.fn(() => release);
  const onSignOut = vi.fn(
    (): Promise<ShellMessage | null> => Promise.resolve({ text: strings.shell.signOutFailed }),
  );
  const onSwitchRole = vi.fn((): Promise<ShellMessage | null> => new Promise(() => undefined));
  const view = render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={{
            personId: 'a'.repeat(32),
            fullName: 'مدير تجريبي',
            gender: null,
            activeRole: 'admin',
            roles: ['admin', 'teacher'],
            mustChangePassword: false,
          }}
          api={api}
          onSignOut={onSignOut}
          onSwitchRole={onSwitchRole}
          onLoaded={() => undefined}
          onChunkFailure={() => true}
          holdUpdates={holdUpdates}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  const creations = () => sent.filter(({ path: to }) => /accounts|students/.test(to));
  return {
    history,
    sent,
    creations,
    holdUpdates,
    release,
    onSignOut,
    onSwitchRole,
    view,
    ended: () => ended,
  };
}

const click = async (element: Element) => {
  fireEvent.click(element);
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const nameField = () => screen.getByLabelText<HTMLInputElement>(peopleStrings.fullName);
const type = (name: string) => fireEvent.change(nameField(), { target: { value: name } });
const password = () => within(screen.getByRole('main')).queryByText(PASSWORD);
const tab = () =>
  screen.getAllByRole('link', { name: strings.tabs.settings })[0] as HTMLAnchorElement;
/** The browser's own question before a page goes. */
const asks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }));

async function openForm(kind: 'student' | 'parent' | 'teacher') {
  await settle();
  await click(button(peopleStrings.add));
  await click(button(new RegExp(`^${peopleStrings.kind[kind]}`)));
}
/** Holds the answer to one path until `arrive` is called. */
function slow(path: RegExp) {
  let arrive: () => void = () => undefined;
  const network: Network = async (to, body) => {
    if (path.test(to)) await new Promise<void>((resolve) => (arrive = resolve));
    return willing(to, body);
  };
  return {
    network,
    arrive: async () => {
      await act(async () => arrive());
      await settle();
    },
  };
}
const press = async (name: string) => {
  const pressed = button(name);
  pressed.focus();
  await click(pressed);
};
async function signOut() {
  await click(button(strings.shell.account));
  await click(button(strings.shell.signOut));
  await click(button(strings.shell.signOut));
}
async function create(name = NAME) {
  await openForm('parent');
  type(name);
  await click(button(peopleStrings.genders.male));
  await click(button(peopleStrings.createAccount));
}

// The pages load on demand: once here, so no test waits for the import.
beforeEach(async () => {
  await Promise.all([
    import('./pages.tsx'),
    import('./add.tsx'),
    import('../../../features/shell/sheets.tsx'),
  ]);
});
afterEach(() => vi.restoreAllMocks());

describe('the form', () => {
  it('creates an account once, with an ID of its own and the chosen role', async () => {
    const { creations, history } = setup();
    await openForm('teacher');
    expect(history.path()).toBe(ADD_PATH);
    type('  معلم   1 ');
    await click(button(peopleStrings.genders.female));
    await click(button(peopleStrings.createAccount));
    expect(creations()).toEqual([
      {
        path: '/api/admin/accounts',
        body: {
          personId: expect.stringMatching(/^[0-9a-f]{32}$/),
          fullName: 'معلم 1',
          gender: 'female',
          roles: ['teacher'],
        },
      },
    ]);
    expect(password()).toBeTruthy();
    expect(history.path()).toBe(ADD_PATH);
  });

  it('asks for what is missing before sending anything', async () => {
    const { sent } = setup();
    await openForm('parent');
    const before = sent.length;
    await click(button(peopleStrings.createAccount));
    expect(screen.getByText(peopleStrings.nameMissing)).toBeTruthy();
    expect(screen.getByText(peopleStrings.genderMissing)).toBeTruthy();
    expect(document.activeElement).toBe(nameField());
    type('ا'.repeat(201));
    await click(button(peopleStrings.createAccount));
    expect(screen.getByText(peopleStrings.nameTooLong)).toBeTruthy();
    expect(sent).toHaveLength(before);
  });

  it('asks about someone with the same name, again after the name changes', async () => {
    const { creations, history } = setup((path, body) =>
      path.endsWith('/same-name')
        ? Response.json({
            people: [
              {
                personId: OTHER,
                fullName: body['fullName'],
                student: false,
                children: [],
                roles: ['parent'],
              },
            ],
          })
        : willing(path, body),
    );
    await openForm('parent');
    type(NAME);
    await click(button(peopleStrings.genders.male));
    await press(peopleStrings.createAccount);
    // The pressed button is gone; the focus is on the question, not lost.
    expect(document.activeElement).toBe(screen.getByRole('alert'));
    expect(screen.getByRole('alert').textContent).toContain('، ولي أمر.');
    expect(creations()).toEqual([]);
    type('ولي أمر 2');
    expect(screen.queryByRole('alert')).toBeNull();
    await click(button(peopleStrings.createAccount));
    await click(button(peopleStrings.anotherPerson));
    expect(creations()).toHaveLength(1);
    expect(password()).toBeTruthy();
    expect(history.path()).toBe(ADD_PATH);
  });

  it('creates nobody when the same-name check fails', async () => {
    const { creations } = setup((path, body) =>
      path.endsWith('/same-name') ? problem(500, 'internal_error') : willing(path, body),
    );
    await create();
    expect(screen.getByRole('alert')).toBeTruthy();
    expect(creations()).toEqual([]);
  });

  it('keeps one ID across a retry, and opens the file of an account made before', async () => {
    let tries = 0;
    const { creations, history } = setup((path, body) => {
      if (path !== '/api/admin/accounts') return willing(path, body);
      tries += 1;
      if (tries === 1) throw new TypeError('Failed to fetch');
      return problem(409, 'already_exists');
    });
    await create();
    expect(screen.getByText(strings.errors.offline)).toBeTruthy();
    expect(asks()).toBe(false);
    await click(button(peopleStrings.createAccount));
    expect(screen.getByText(peopleStrings.accountExists)).toBeTruthy();
    const ids = creations().map(({ body }) => body['personId']);
    expect(new Set(ids).size).toBe(1);
    await click(button(peopleStrings.openFile));
    expect(history.path()).toBe(`/people/${ids[0]}`);
  });

  it('keeps the focus when an answered question brings back the button, then a message', async () => {
    setup((path, body) => {
      if (path === '/api/admin/accounts') return problem(409, 'already_exists');
      return path.endsWith('/same-name')
        ? Response.json({
            people: [
              {
                personId: OTHER,
                fullName: body['fullName'],
                student: false,
                children: [],
                roles: ['parent'],
              },
            ],
          })
        : nobody();
    });
    await create();
    await press(peopleStrings.anotherPerson);
    const message = screen.getByText(peopleStrings.accountExists);
    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.contains(message)).toBe(true);
  });

  it('does not ask whether the person it just tried to make is someone else', async () => {
    let made = '';
    const { creations } = setup((path, body) => {
      if (path === '/api/admin/accounts') {
        if (made !== '') return problem(409, 'already_exists');
        made = String(body['personId']);
        throw new TypeError('Failed to fetch');
      }
      return path.endsWith('/same-name') && made !== ''
        ? Response.json({
            people: [
              { personId: made, fullName: NAME, student: false, children: [], roles: ['parent'] },
            ],
          })
        : willing(path, body);
    });
    await create();
    await click(button(peopleStrings.createAccount));
    expect(creations()).toHaveLength(2);
    expect(screen.getByText(peopleStrings.accountExists)).toBeTruthy();
  });

  it('sends the account once more when the server was busy', async () => {
    let tries = 0;
    const { creations } = setup((path, body) => {
      if (path !== '/api/admin/accounts') return willing(path, body);
      tries += 1;
      if (tries > 1) return slip(body);
      const busy = problem(503, 'service_busy');
      busy.headers.set('retry-after', '0');
      return busy;
    });
    await create();
    expect(creations()).toHaveLength(2);
    expect(password()).toBeTruthy();
  });

  it.each(['parent', 'student'] as const)(
    'holds a link and a sign-out while it asks about the name of a %s',
    async (kind) => {
      const { network, arrive } = slow(/same-name$/);
      const { history, onSignOut, creations } = setup(network);
      await openForm(kind);
      type(NAME);
      await click(button(peopleStrings.genders.male));
      await click(
        button(kind === 'student' ? peopleStrings.saveStudent : peopleStrings.createAccount),
      );
      await click(tab());
      expect(history.path()).toBe(ADD_PATH);
      await signOut();
      expect(onSignOut).not.toHaveBeenCalled();
      expect(creations()).toEqual([]);
      await arrive();
      expect(creations()).toHaveLength(1);
      // A student has nothing to print, so the sign-out goes on; a slip is asked about first.
      expect(onSignOut).toHaveBeenCalledTimes(kind === 'student' ? 1 : 0);
      if (kind === 'parent') expect(screen.getByText(peopleStrings.leaveBody(1))).toBeTruthy();
    },
  );

  it.each(['parent', 'student'] as const)(
    'leaves the admin where they went when a %s is saved after a long-press on Back',
    async (kind) => {
      const { network, arrive } = slow(/(accounts|students)$/);
      const { history } = setup(network);
      await openForm(kind);
      type(NAME);
      await click(button(peopleStrings.genders.male));
      await click(
        button(kind === 'student' ? peopleStrings.saveStudent : peopleStrings.createAccount),
      );
      await act(async () => history.push('/people'));
      await openForm('teacher');
      type('معلم 1');
      await arrive();
      expect(history.path()).toBe(ADD_PATH);
      expect(nameField().value).toBe('معلم 1');
    },
  );

  it('says when the server refuses the name', async () => {
    setup((path, body) =>
      path === '/api/admin/accounts' ? problem(422, 'validation_failed') : willing(path, body),
    );
    await create();
    expect(screen.getByText(peopleStrings.nameInvalid)).toBeTruthy();
  });

  it('saves a student without a slip and returns to the list', async () => {
    const { history, creations } = setup();
    await openForm('student');
    expect(screen.queryByText(peopleStrings.noNumbers)).toBeNull();
    type('طالب 1');
    await click(button(peopleStrings.genders.male));
    await click(button(peopleStrings.saveStudent));
    expect(creations()[0]?.path).toBe('/api/admin/students');
    expect(history.path()).toBe('/people');
    expect(screen.getByText(peopleStrings.studentSaved)).toBeTruthy();
    expect(asks()).toBe(false);
  });

  it('asks whom to add when its address opens alone, and closes to the list', async () => {
    const { history } = setup(willing, ADD_PATH);
    await settle();
    await click(button(strings.shell.cancel));
    expect(history.path()).toBe('/people');
  });
});

describe('a slip not yet printed', () => {
  it('stays through a link until the admin says to leave without it', async () => {
    const { history, holdUpdates, release } = setup();
    await create();
    expect(holdUpdates).toHaveBeenCalled();
    expect(asks()).toBe(true);
    await click(tab());
    const sheet = within(screen.getByRole('dialog'));
    expect(sheet.getByText(peopleStrings.leaveBody(1))).toBeTruthy();
    await click(sheet.getByRole('button', { name: peopleStrings.backToSlips }));
    expect(history.path()).toBe(ADD_PATH);
    expect(password()).toBeTruthy();
    await click(tab());
    await click(button(peopleStrings.leave));
    expect(history.path()).toBe('/settings');
    expect(document.body.textContent).not.toContain(PASSWORD);
    expect(asks()).toBe(false);
    expect(release).toHaveBeenCalledTimes(holdUpdates.mock.calls.length);
  });

  it('is what «back to the slips» shows, also from the form of the next person', async () => {
    const { history } = setup();
    await create();
    await click(button(peopleStrings.add));
    await click(button(new RegExp(`^${peopleStrings.kind.teacher}`)));
    expect(password()).toBeNull();
    await click(tab());
    await click(button(peopleStrings.backToSlips));
    expect(history.path()).toBe(ADD_PATH);
    expect(password()).toBeTruthy();
    expect(screen.queryByLabelText(peopleStrings.fullName)).toBeNull();
  });

  it('waits behind the list’s link when the page was left without a question', async () => {
    const { history } = setup();
    await create();
    // As a long-press on Back does, past the held entry.
    await act(async () => history.push('/people'));
    await settle();
    expect(password()).toBeNull();
    await click(screen.getByRole('link', { name: peopleStrings.unprinted(1) }));
    expect(password()).toBeTruthy();
  });

  it('does not come back on screen once it is on paper and the admin has left', async () => {
    const { history } = setup();
    await create();
    await act(async () => void window.dispatchEvent(new Event('afterprint')));
    await click(tab());
    expect(history.path()).toBe('/settings');
    await act(async () => history.push(ADD_PATH));
    await settle();
    expect(document.body.textContent).not.toContain(PASSWORD);
  });

  it('holds a sign-out pressed while the account is being created', async () => {
    const { network, arrive } = slow(/accounts$/);
    const { onSignOut } = setup(network);
    await create();
    await signOut();
    await arrive();
    expect(onSignOut).not.toHaveBeenCalled();
    expect(screen.getByText(peopleStrings.leaveBody(1))).toBeTruthy();
  });

  it('is not lost by leaving while the account is being created', async () => {
    const { network, arrive } = slow(/accounts$/);
    const { history } = setup(network);
    await create();
    expect(asks()).toBe(true);
    await click(tab());
    expect(history.path()).toBe(ADD_PATH);
    await arrive();
    expect(password()).toBeTruthy();
  });

  it('holds a sign-out, and stays when that sign-out fails', async () => {
    const { onSignOut } = setup();
    await create();
    await signOut();
    expect(onSignOut).not.toHaveBeenCalled();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
    await click(button(peopleStrings.leave));
    expect(onSignOut).toHaveBeenCalledOnce();
    expect(screen.getByText(strings.shell.signOutFailed)).toBeTruthy();
    await click(button(peopleStrings.backToSlips));
    expect(password()).toBeTruthy();
    expect(asks()).toBe(true);
  });

  it('lets a confirmed role switch replace the page without a second question', async () => {
    const { onSwitchRole } = setup();
    await create();
    await click(button(new RegExp(strings.shell.changeRole)));
    await click(button(strings.roles.teacher));
    expect(onSwitchRole).not.toHaveBeenCalled();
    await click(button(peopleStrings.leave));
    expect(onSwitchRole).toHaveBeenCalledWith('teacher');
    expect(asks()).toBe(false);
  });

  it('is printed with the others still waiting, and marked only by the browser', async () => {
    const print = vi.fn();
    Object.defineProperty(window, 'print', { value: print, configurable: true });
    setup();
    await create();
    await click(button(peopleStrings.add));
    await click(button(new RegExp(`^${peopleStrings.kind.teacher}`)));
    type('معلم 1');
    await click(button(peopleStrings.genders.male));
    await click(button(peopleStrings.createAccount));
    expect(screen.getByText(peopleStrings.slipsOfVisit(2))).toBeTruthy();
    const sheets = () => document.querySelectorAll('[data-print-sheets] section');
    expect(sheets()).toHaveLength(2);
    const printed = sheets()[0]?.textContent ?? '';
    expect(printed.indexOf(peopleStrings.link)).toBeLessThan(printed.indexOf(strings.login.code));
    await click(button(peopleStrings.print));
    expect(print).toHaveBeenCalledOnce();
    expect(asks()).toBe(true);
    await act(async () => void window.dispatchEvent(new Event('afterprint')));
    expect(asks()).toBe(false);
    // All are on paper: printing again brings all of them, for a sheet that came out badly.
    expect(sheets()).toHaveLength(2);
  });

  it('goes with the session, and is in no address and no storage', async () => {
    const { history, view } = setup();
    await create();
    const kept = JSON.stringify([
      history.moves,
      { ...window.localStorage },
      { ...window.sessionStorage },
      window.history.state,
    ]);
    expect(kept).not.toContain(PASSWORD);
    expect(kept).not.toContain(NAME);
    view.unmount();
    expect(document.body.textContent).not.toContain(PASSWORD);
    expect(document.body.dataset['print']).toBeUndefined();
    expect(asks()).toBe(false);
  });

  it('has no axe violation, nor has the form', async () => {
    setup();
    await openForm('parent');
    const check = () =>
      axe.run(screen.getByRole('main'), { rules: { 'color-contrast': { enabled: false } } });
    expect((await check()).violations).toEqual([]);
    type(NAME);
    await click(button(peopleStrings.genders.male));
    await click(button(peopleStrings.createAccount));
    expect((await check()).violations).toEqual([]);
  });
});
