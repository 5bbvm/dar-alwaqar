// What an admin changes on a person's page, in the admin's layout over the real API wrapper and a fake
// network (T1.3a): each question, the admin's own password, conflicts, and a new slip that is never lost.
// Synthetic people only.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
import { adminStrings } from '../strings.ts';
import type { PersonPage } from './people-api.ts';
import { peopleStrings } from './strings.ts';

const chunks = vi.hoisted(() => ({ addFails: false }));
vi.mock('../../../platform/pwa/chunk.ts', async (original) => {
  const real = await original<typeof import('../../../platform/pwa/chunk.ts')>();
  return {
    ...real,
    loadChunk: (load: () => Promise<unknown>) =>
      chunks.addFails && load.toString().includes('add.tsx')
        ? Promise.reject(new real.ChunkLoadError(new Error('offline')))
        : real.loadChunk(load),
  };
});

const ID = '5'.repeat(32);
const NAME = 'ولي أمر 1';
const PASSWORD = 'abcd-efgh-jkmn';
const URL_OF = `/api/admin/people/${ID}`;
const ACCOUNT = `/api/admin/accounts/${ID}`;

const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
type Account = NonNullable<PersonPage['account']>;
const parent: PersonPage = {
  personId: ID,
  fullName: NAME,
  gender: 'female',
  version: 3,
  student: false,
  guardians: [],
  children: [],
  enrollments: [],
  account: {
    loginCode: '48217360',
    status: 'active',
    awaitingFirstSignIn: false,
    push: null,
    roles: ['parent'],
  },
};
const withAccount = (account: Partial<Account>): PersonPage => ({
  ...parent,
  account: { ...(parent.account as Account), ...account },
});

/** A server that knows one person and does what it is asked, unless `answer` says otherwise. */
function setup(
  initial = parent,
  answer: (call: string, stored: PersonPage) => Response | Promise<Response> | undefined = () =>
    undefined,
) {
  let stored = initial;
  const calls: string[] = [];
  const bodies: unknown[] = [];
  const change = (call: string, body: Record<string, unknown>): Response => {
    const account = stored.account as Account;
    const role = /\/roles\/(\w+)$/.exec(call)?.[1] as Account['roles'][number] | undefined;
    if (call === `PUT ${URL_OF}`) {
      stored = { ...stored, fullName: String(body['fullName']), version: stored.version + 1 };
      return Response.json({
        fullName: stored.fullName,
        gender: 'female',
        version: stored.version,
      });
    }
    if (role !== undefined) {
      const others = account.roles.filter((held) => held !== role);
      stored = withAccount({
        ...account,
        roles: call.startsWith('PUT') ? [...others, role] : others,
      });
    } else if (call.endsWith('/disable')) stored = withAccount({ ...account, status: 'disabled' });
    else if (call.endsWith('/enable')) stored = withAccount({ ...account, status: 'active' });
    else {
      return Response.json({
        personId: ID,
        fullName: stored.fullName,
        loginCode: '48217360',
        temporaryPassword: PASSWORD,
        expiresAt: 0,
      });
    }
    return new Response(null, { status: 204 });
  };
  const signals: string[] = [];
  const real = createApi('https://app.example', (signal) => signals.push(signal), (async (
    request: Request,
  ) => {
    const { pathname } = new URL(request.url);
    const text = await request.text();
    const call = `${request.method} ${pathname}`;
    if (pathname.endsWith('/search')) {
      return Response.json({ total: 0, awaitingFirstSignIn: 0, people: [] });
    }
    calls.push(call);
    const body = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
    if (text !== '') bodies.push(body);
    const special = await answer(call, stored);
    if (special !== undefined) return special;
    return call === `GET ${URL_OF}` ? Response.json(stored) : change(call, body);
  }) as typeof fetch);
  const api = { ...fakeApi(), request: real.request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory(`/people/${ID}`);
  const onChunkFailure = vi.fn(() => false);
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={{
            personId: 'a'.repeat(32),
            fullName: 'مدير تجريبي',
            gender: null,
            activeRole: 'admin',
            roles: ['admin'],
            mustChangePassword: false,
          }}
          api={api}
          onSignOut={() => new Promise(() => undefined)}
          onSwitchRole={() => new Promise(() => undefined)}
          onLoaded={() => undefined}
          onChunkFailure={onChunkFailure}
          holdUpdates={() => () => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  const changes = () => calls.filter((call) => !call.startsWith('GET'));
  const store = (next: PersonPage) => {
    stored = next;
  };
  return { api, history, calls, changes, bodies, signals, store, onChunkFailure };
}

const click = async (element: HTMLElement) => {
  element.focus();
  fireEvent.click(element);
  await settle();
};
const button = (name: string) => screen.getByRole('button', { name });
const dialog = () => within(screen.getByRole('dialog'));
const inDialog = (name: string) => dialog().getByRole('button', { name });
const nameField = () => screen.getByLabelText<HTMLInputElement>(peopleStrings.fullName);
const heading = () => screen.getByRole('heading', { level: 1 });
async function rename(to: string) {
  await settle();
  await click(button(peopleStrings.rename));
  fireEvent.change(nameField(), { target: { value: to } });
  await click(inDialog(adminStrings.save));
}
/** The server wants the password until it has been given. */
const wantsPassword = (needs: (call: string) => boolean) => {
  const state = { proved: false };
  const answer = (call: string) =>
    needs(call) && !state.proved ? problem(403, 'reauth_required') : undefined;
  return { state, answer };
};
async function givePassword(submit: string) {
  const field = dialog().getByLabelText(adminStrings.currentPassword);
  expect(document.activeElement).toBe(field);
  expect(dialog().getByText(adminStrings.ownPassword)).toBeTruthy();
  fireEvent.change(field, { target: { value: 'own password' } });
  await click(inDialog(submit));
}

beforeEach(async () => {
  chunks.addFails = false;
  await Promise.all([import('./pages.tsx'), import('./account-sheets.tsx'), import('./add.tsx')]);
});
afterEach(() => vi.restoreAllMocks());

describe('the name', () => {
  it('is saved from the version read, with the gender as it is', async () => {
    const { bodies } = setup();
    await rename('  ولي   أمر 2 ');
    expect(bodies).toEqual([{ fullName: 'ولي أمر 2', gender: 'female', version: 3 }]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(heading().textContent).toBe('ولي أمر 2');
    expect(screen.getByText(adminStrings.saved)).toBeTruthy();
  });

  it('that the server refuses says so in the sheet', async () => {
    setup(parent, (call) =>
      call.startsWith('PUT') ? problem(422, 'validation_failed') : undefined,
    );
    await rename('ولي أمر 2');
    expect(dialog().getByText(peopleStrings.nameInvalid)).toBeTruthy();
  });

  it('is not taken for saved when someone else changed the gender meanwhile', async () => {
    const { store } = setup(parent, (call) =>
      call.startsWith('PUT') ? problem(409, 'stale_version') : undefined,
    );
    await settle();
    store({ ...parent, fullName: 'ولي أمر 2', gender: 'male', version: 4 });
    await rename('ولي أمر 2');
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
  });

  it('is sent in the one form names are stored in', async () => {
    const { bodies } = setup();
    await rename('\u0627\u0654حمد');
    expect(bodies).toMatchObject([{ fullName: '\u0623حمد' }]);
  });

  it('is checked before anything is sent, and an unchanged one sends nothing', async () => {
    const { changes } = setup();
    await rename(' ');
    expect(screen.getByText(peopleStrings.nameMissing)).toBeTruthy();
    expect(document.activeElement).toBe(nameField());
    fireEvent.change(nameField(), { target: { value: NAME } });
    await click(inDialog(adminStrings.save));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(changes()).toEqual([]);
  });

  it('is not overwritten when another admin changed it, and shows theirs', async () => {
    const { store } = setup(parent, (call) =>
      call.startsWith('PUT') ? problem(409, 'stale_version') : undefined,
    );
    await settle();
    store({ ...parent, fullName: 'ولي أمر 9', version: 4 });
    await rename('ولي أمر 2');
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
    expect(dialog().queryByRole('button', { name: adminStrings.save })).toBeNull();
    expect(document.activeElement).toBe(inDialog(adminStrings.showCurrent));
    await click(inDialog(adminStrings.showCurrent));
    expect(heading().textContent).toBe('ولي أمر 9');
    expect(screen.queryByText(adminStrings.saved)).toBeNull();
  });

  it('counts as saved when the first answer was lost and the second is a conflict with itself', async () => {
    let tries = 0;
    const { store } = setup(parent, (call) => {
      if (!call.startsWith('PUT')) return undefined;
      tries += 1;
      if (tries > 1) return problem(409, 'stale_version');
      store({ ...parent, fullName: 'ولي أمر 2', version: 4 });
      throw new TypeError('Failed to fetch');
    });
    await rename('ولي أمر 2');
    expect(dialog().getByText(strings.errors.offline)).toBeTruthy();
    await click(inDialog(adminStrings.save));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(adminStrings.saved)).toBeTruthy();
  });

  it('of an admin asks for the password, keeps what was typed, and reads the admins again', async () => {
    const { state, answer } = wantsPassword((call) => call.startsWith('PUT'));
    const { api, bodies } = setup(withAccount({ loginCode: null, roles: ['admin'] }), answer);
    api.reauth.mockImplementation(async () => {
      state.proved = true;
      return { ok: false, failure: { kind: 'network' } };
    });
    await rename('مدير 2');
    await givePassword(adminStrings.save);
    expect(dialog().getByText(strings.errors.offline)).toBeTruthy();
    api.reauth.mockImplementation(async () => ok({} as never));
    await click(inDialog(adminStrings.save));
    expect(bodies.at(-1)).toMatchObject({ fullName: 'مدير 2' });
    expect(heading().textContent).toBe('مدير 2');
    expect(api.admins).toHaveBeenCalledOnce();
  });
});

describe('a new password', () => {
  it('asks, takes the admin’s password, and shows the slip once', async () => {
    const { state, answer } = wantsPassword((call) => call.endsWith('/reset-password'));
    const { api, history, changes } = setup(parent, answer);
    api.reauth.mockImplementation(async () => {
      state.proved = true;
      return ok({} as never);
    });
    await settle();
    await click(button(peopleStrings.newPassword));
    // The joined «لـ» stays joined to a name in Arabic letters.
    expect(screen.getByRole('dialog', { name: 'كلمة مرور جديدة لولي أمر 1؟' })).toBeTruthy();
    expect(changes()).toEqual([]);
    await click(inDialog(peopleStrings.resetConfirm));
    expect(dialog().getByText(peopleStrings.resetBody)).toBeTruthy();
    await givePassword(peopleStrings.resetConfirm);
    expect(changes()).toHaveLength(2);
    expect(history.path()).toBe(ADD_PATH);
    expect(within(screen.getByRole('main')).getByText(PASSWORD)).toBeTruthy();
    expect(screen.getByText(peopleStrings.unprinted(1))).toBeTruthy();
  });

  it('is not asked for when the page that shows it cannot load', async () => {
    chunks.addFails = true;
    const { changes, onChunkFailure } = setup();
    await settle();
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await click(button(peopleStrings.newPassword));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(strings.errorScreen.title)).toBeTruthy();
    expect(onChunkFailure).toHaveBeenCalled();
    expect(changes()).toEqual([]);
  });

  it('is shown even when the admin went back while it was made', async () => {
    let arrive: () => void = () => undefined;
    const { history } = setup(parent, (call) =>
      call.endsWith('/reset-password')
        ? new Promise((resolve) => (arrive = () => resolve(undefined as never)))
        : undefined,
    );
    await settle();
    await click(button(peopleStrings.newPassword));
    await click(inDialog(peopleStrings.resetConfirm));
    await act(async () => history.push('/people'));
    await act(async () => arrive());
    await settle();
    expect(history.path()).toBe(ADD_PATH);
    expect(within(screen.getByRole('main')).getByText(PASSWORD)).toBeTruthy();
  });

  it('is not made when the admin went back while their own password was checked', async () => {
    let checked: () => void = () => undefined;
    const { answer } = wantsPassword((call) => call.endsWith('/reset-password'));
    const { api, history, changes } = setup(parent, answer);
    api.reauth.mockImplementation(
      () => new Promise((resolve) => (checked = () => resolve(ok({} as never)))),
    );
    await settle();
    await click(button(peopleStrings.newPassword));
    await click(inDialog(peopleStrings.resetConfirm));
    await givePassword(peopleStrings.resetConfirm);
    await act(async () => history.push('/people'));
    await act(async () => checked());
    await settle();
    expect(changes()).toHaveLength(1);
  });

  it('keeps a name in other letters apart from the joined «لـ»', async () => {
    setup({ ...parent, fullName: 'Test 1' });
    await settle();
    await click(button(peopleStrings.newPassword));
    expect(screen.getByRole('heading', { level: 2, name: /جديدة/ }).textContent).toBe(
      'كلمة مرور جديدة لـ\u2068Test 1\u2069؟',
    );
  });

  it('is waited for through the second try after a busy answer, which nobody gets who left', async () => {
    const { history, changes } = setup(parent, (call) => {
      if (!call.endsWith('/reset-password')) return undefined;
      const busy = problem(503, 'service_busy');
      busy.headers.set('retry-after', '1');
      return busy;
    });
    await settle();
    await click(button(peopleStrings.newPassword));
    await click(inDialog(peopleStrings.resetConfirm));
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(false);
    await act(async () => history.push('/people'));
    await act(() => new Promise((resolve) => setTimeout(resolve, 1100)));
    await settle();
    expect(changes()).toHaveLength(1);
    expect(window.dispatchEvent(new Event('beforeunload', { cancelable: true }))).toBe(true);
  });

  it('says when another admin was quicker, and offers no second try from the old page', async () => {
    setup(parent, (call) =>
      call.endsWith('/reset-password') ? problem(409, 'stale_version') : undefined,
    );
    await settle();
    await click(button(peopleStrings.newPassword));
    await click(inDialog(peopleStrings.resetConfirm));
    expect(dialog().getByText(adminStrings.stale)).toBeTruthy();
    expect(dialog().queryByRole('button', { name: peopleStrings.resetConfirm })).toBeNull();
  });
});

describe('the roles', () => {
  it('are given and taken after a question, and the page shows them', async () => {
    const { changes } = setup();
    await settle();
    const teacher = () => button(adminStrings.roleNames.teacher);
    expect(teacher().getAttribute('aria-pressed')).toBe('false');
    await click(teacher());
    await click(inDialog(peopleStrings.grant));
    expect(teacher().getAttribute('aria-pressed')).toBe('true');
    await click(teacher());
    await click(inDialog(peopleStrings.revoke));
    expect(teacher().getAttribute('aria-pressed')).toBe('false');
    expect(changes()).toEqual([`PUT ${ACCOUNT}/roles/teacher`, `DELETE ${ACCOUNT}/roles/teacher`]);
  });

  it('keep the last one without asking, or when the server says it is the last', async () => {
    const { changes, store } = setup(withAccount({ roles: ['parent', 'teacher'] }), (call) =>
      call.startsWith('DELETE') ? problem(409, 'last_role') : undefined,
    );
    await settle();
    await click(button(adminStrings.roleNames.parent));
    await click(inDialog(peopleStrings.revoke));
    expect(dialog().getByText(peopleStrings.lastRole)).toBeTruthy();
    store(parent);
    await click(inDialog(strings.shell.cancel));
    expect(changes()).toHaveLength(1);
    // The server knew better than the page, so the page reads again.
    expect(button(adminStrings.roleNames.teacher).getAttribute('aria-pressed')).toBe('false');
  });

  it('say at once that the only role stays', async () => {
    const { changes } = setup();
    await settle();
    await click(button(adminStrings.roleNames.parent));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(peopleStrings.lastRole);
    expect(changes()).toEqual([]);
  });

  it('of an admin can change, but not their password, their status or the admin role', async () => {
    setup(withAccount({ loginCode: null, roles: ['admin'] }));
    await settle();
    expect(button(adminStrings.roleNames.teacher)).toBeTruthy();
    expect(screen.queryByRole('button', { name: adminStrings.roleNames.admin })).toBeNull();
    expect(screen.queryByRole('button', { name: peopleStrings.newPassword })).toBeNull();
    expect(screen.queryByRole('button', { name: peopleStrings.disable })).toBeNull();
  });
});

describe('the account', () => {
  it('is disabled and enabled again, and the focus never gets lost', async () => {
    const { changes } = setup();
    await settle();
    await click(button(peopleStrings.disable));
    expect(dialog().getByText(peopleStrings.disableBody)).toBeTruthy();
    expect(inDialog(adminStrings.back)).toBeTruthy();
    await click(inDialog(peopleStrings.disable));
    await settle();
    expect(screen.getByText(peopleStrings.disabled)).toBeTruthy();
    expect(document.activeElement).toBe(heading());
    // Only one thing is offered for it.
    for (const name of [peopleStrings.rename, peopleStrings.newPassword, peopleStrings.disable]) {
      expect(screen.queryByRole('button', { name })).toBeNull();
    }
    expect(screen.queryByRole('button', { name: adminStrings.roleNames.parent })).toBeNull();
    await click(button(peopleStrings.enable));
    await click(inDialog(peopleStrings.enable));
    expect(button(peopleStrings.disable)).toBeTruthy();
    expect(changes()).toEqual([`POST ${ACCOUNT}/disable`, `POST ${ACCOUNT}/enable`]);
  });

  it('is read again when the admin gives up after an answer was lost', async () => {
    const { store } = setup(parent, (call) => {
      if (!call.endsWith('/disable')) return undefined;
      store(withAccount({ status: 'disabled' }));
      throw new TypeError('Failed to fetch');
    });
    await settle();
    await click(button(peopleStrings.disable));
    await click(inDialog(peopleStrings.disable));
    expect(dialog().getByText(strings.errors.offline)).toBeTruthy();
    await click(inDialog(adminStrings.back));
    expect(screen.getByText(peopleStrings.disabled)).toBeTruthy();
  });

  it('leaves the focus alone on the page the admin went to meanwhile', async () => {
    let arrive: () => void = () => undefined;
    const { history } = setup(parent, (call) =>
      call.endsWith('/disable')
        ? new Promise((resolve) => (arrive = () => resolve(problem(403, 'reauth_required'))))
        : undefined,
    );
    await settle();
    await click(button(peopleStrings.disable));
    await click(inDialog(peopleStrings.disable));
    await act(async () => history.push('/people'));
    await settle();
    const search = screen.getByLabelText(peopleStrings.search);
    search.focus();
    await act(async () => arrive());
    await settle();
    expect(document.activeElement).toBe(search);
  });

  it('that is gone, or an admin’s by now, is read again', async () => {
    const { store } = setup(parent, (call) =>
      call.endsWith('/disable') ? problem(404, 'not_found') : undefined,
    );
    await settle();
    await click(button(peopleStrings.disable));
    store(withAccount({ loginCode: null, roles: ['parent', 'admin'] }));
    await click(inDialog(peopleStrings.disable));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByRole('button', { name: peopleStrings.disable })).toBeNull();
    expect(screen.queryByText(adminStrings.saved)).toBeNull();
  });

  it('of a child does not exist: only the name can change', async () => {
    setup({ ...parent, student: true, account: null });
    await settle();
    expect(button(peopleStrings.rename)).toBeTruthy();
    expect(screen.queryByText(peopleStrings.account)).toBeNull();
    expect(screen.queryByRole('button', { name: adminStrings.roleNames.parent })).toBeNull();
  });
});

it('has no axe violation on the page, nor in a sheet at the password step', async () => {
  const { answer } = wantsPassword((call) => call.endsWith('/disable'));
  setup(parent, answer);
  await settle();
  const check = async (role: 'main' | 'dialog') =>
    (await axe.run(screen.getByRole(role), { rules: { 'color-contrast': { enabled: false } } }))
      .violations;
  expect(await check('main')).toEqual([]);
  await click(button(peopleStrings.disable));
  await click(inDialog(peopleStrings.disable));
  expect(dialog().getByLabelText(adminStrings.currentPassword)).toBeTruthy();
  expect(await check('dialog')).toEqual([]);
});
