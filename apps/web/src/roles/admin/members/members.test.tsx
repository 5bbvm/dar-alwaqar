// The admins on the settings page, over the real API wrapper and a fake network (T1.3c): who is offered what,
// what each question says before it is sent, and that nothing shown once is lost. Synthetic people only.
import { fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import AdminLayout from '../layout.tsx';
import { peopleStrings } from '../people/strings.ts';
import { adminStrings } from '../strings.ts';
import type { Member } from './members-api.ts';
import { memberStrings } from './strings.ts';

// Loaded before the first test: a page still loading its code looks at rest, and a busy computer loads slowly.
beforeAll(async () => {
  await Promise.all([
    import('../people/pages.tsx'),
    import('../people/add.tsx'),
    import('../people/account-sheets.tsx'),
    import('./member-sheet.tsx'),
    import('./add-sheet.tsx'),
  ]);
});

const id = (n: number) => String(n).repeat(32);
const SELF = id(1);
const PEER = 'عضو إدارة 2';
const NAME = 'عضو إدارة 3';
const SETUP = 'ABCDE-FGHJK-MNPQR-STVWX-YZ1234';
const PASSWORD = 'abcd-efgh-jkmn';
const member = (change: Partial<Member> = {}): Member => ({
  personId: id(2),
  fullName: PEER,
  self: false,
  status: 'active',
  secondFactor: true,
  reissuable: false,
  ...change,
});
const ME = member({ personId: SELF, fullName: 'مدير تجريبي', self: true });
const listed = (n: number, fullName: string, account: object = {}) => ({
  personId: id(n),
  fullName,
  children: [],
  account: { status: 'active', awaitingFirstSignIn: false, ...account },
});
const slip = (personId: unknown, fullName: unknown) => ({
  personId,
  fullName,
  loginCode: '48217360',
  temporaryPassword: PASSWORD,
  expiresAt: 0,
  enrolmentCode: SETUP,
  enrolmentCodeExpiresAt: Date.UTC(2027, 0, 1),
});
const problem = (status: number, code: string): Response =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

async function setup({
  path = '/settings',
  members = [ME, member()],
  same = [],
  people = [],
  answer = () => undefined,
}: {
  readonly path?: string;
  readonly members?: readonly Member[];
  readonly same?: readonly unknown[];
  readonly people?: readonly unknown[];
  readonly answer?: (call: string) => Response | undefined;
} = {}) {
  const changes: { call: string; body: Record<string, unknown> }[] = [];
  let reads = 0;
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname } = new URL(asked.url);
    const text = await asked.text();
    const body = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
    const call = `${asked.method} ${pathname.replace('/api/admin', '')}`;
    if (call === 'GET /admins/members') {
      reads += 1;
      return Response.json({ admins: members });
    }
    if (call === 'GET /settings') {
      return Response.json({ contactPhone: null, groupLink: null, version: 1 });
    }
    if (call === 'POST /people/same-name') return Response.json({ people: same });
    if (call === 'POST /people/search') {
      const rows = body['list'] === 'teachers' ? people : [];
      return Response.json({ total: rows.length, awaitingFirstSignIn: 0, people: rows });
    }
    if (asked.method === 'GET') {
      return Response.json({
        personId: SELF,
        fullName: ME.fullName,
        gender: 'male',
        version: 1,
        student: false,
        guardians: [],
        children: [],
        account: {
          loginCode: null,
          status: 'active',
          awaitingFirstSignIn: false,
          roles: ['admin', 'teacher'],
        },
      });
    }
    changes.push({ call, body });
    const special = answer(call);
    if (special !== undefined) return special;
    if (call === 'POST /admins') {
      return Response.json(slip(body['personId'], body['fullName']), { status: 201 });
    }
    if (call.endsWith('/reissue')) return Response.json(slip(id(2), PEER));
    if (call.endsWith('/promote')) {
      return Response.json({ enrolmentCode: SETUP, enrolmentCodeExpiresAt: 0 });
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch);
  const api = { ...fakeApi(), request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  api.latestBackup.mockResolvedValue(ok({ latest: null, stale: false }));
  const history = createMemoryHistory(path);
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={{
            personId: SELF,
            fullName: ME.fullName,
            gender: null,
            activeRole: 'admin',
            roles: ['admin'],
            mustChangePassword: false,
          }}
          api={api}
          onSignOut={() => new Promise(() => undefined)}
          onSwitchRole={() => new Promise(() => undefined)}
          onLoaded={() => undefined}
          onChunkFailure={() => false}
          holdUpdates={() => () => undefined}
          install={fakeInstall()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await settle();
  return { changes, history, api, reads: () => reads };
}

const dialog = () => within(screen.getByRole('dialog'));
const click = async (element: Element) => {
  (element as HTMLElement).focus();
  fireEvent.click(element);
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const press = async (name: string | RegExp) => click(dialog().getByRole('button', { name }));
const manage = () => click(button(adminStrings.manageNamed(isolate(PEER))));
const offered = () =>
  dialog()
    .getAllByRole('button')
    .map((one) => one.textContent)
    .filter((text) => text !== '');
const fillNew = async () => {
  fireEvent.change(dialog().getByLabelText(peopleStrings.fullName), { target: { value: NAME } });
  await press(peopleStrings.genders.female);
};
/** The page, or the sheet over it. */
const noViolation = async () => {
  const part = screen.queryByRole('dialog') ?? screen.getByRole('main');
  const { violations } = await axe.run(part, { rules: { 'color-contrast': { enabled: false } } });
  expect(violations).toEqual([]);
};

describe('the list', () => {
  it('says who is set up and who is disabled, and offers nothing about oneself', async () => {
    await setup({
      members: [
        ME,
        member({ secondFactor: false, reissuable: true }),
        member({ personId: id(3), fullName: NAME, status: 'disabled' }),
      ],
    });
    const row = (text: string) =>
      screen.getAllByRole('listitem').find((one) => one.textContent?.includes(text));
    expect(row(adminStrings.you)?.querySelector('button')).toBeNull();
    expect(row(PEER)?.textContent).toContain(adminStrings.secondFactorMissing);
    expect(row(NAME)?.textContent).toContain(adminStrings.secondFactorOn);
    expect(row(NAME)?.textContent).toContain(adminStrings.memberDisabled);
    await noViolation();
  });

  it.each([
    [
      'who is set up',
      member(),
      [adminStrings.reset, peopleStrings.disable, memberStrings.removeFromAdmins],
    ],
    [
      'who never finished',
      member({ secondFactor: false, reissuable: true }),
      [memberStrings.reissue, peopleStrings.disable, memberStrings.removeFromAdmins],
    ],
    [
      'who is disabled',
      member({ status: 'disabled' }),
      [peopleStrings.enable, memberStrings.removeFromAdmins],
    ],
  ])('offers what fits an admin %s', async (_label, one, expected) => {
    await setup({ members: [ME, one] });
    await manage();
    expect(offered()).toEqual([...expected, strings.shell.cancel]);
  });
});

describe('managing an admin', () => {
  it.each([
    [
      memberStrings.removeFromAdmins,
      member(),
      memberStrings.removeTitle(isolate(PEER)),
      memberStrings.removeBody,
      memberStrings.remove,
      `DELETE /admins/${id(2)}`,
    ],
    [
      peopleStrings.disable,
      member(),
      peopleStrings.disableTitle(isolate(PEER)),
      peopleStrings.disableBody,
      peopleStrings.disable,
      `POST /admins/${id(2)}/disable`,
    ],
    [
      peopleStrings.enable,
      member({ status: 'disabled' }),
      peopleStrings.enableTitle(isolate(PEER)),
      peopleStrings.enableBody,
      peopleStrings.enable,
      `POST /admins/${id(2)}/enable`,
    ],
  ])(
    '«%s» asks first, then reads the list again',
    async (label, one, title, body, submit, call) => {
      const { changes, reads } = await setup({ members: [ME, one] });
      await manage();
      await press(label);
      expect(screen.getByRole('dialog', { name: title })).toBeTruthy();
      expect(dialog().getByText(body)).toBeTruthy();
      expect(changes).toEqual([]);
      await press(submit);
      expect(changes.map((change) => change.call)).toEqual([call]);
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(reads()).toBe(2);
    },
  );

  it('says why someone who is only an admin is not removed', async () => {
    await setup({ answer: () => problem(409, 'last_role') });
    await manage();
    await press(memberStrings.removeFromAdmins);
    await press(memberStrings.remove);
    expect(dialog().getByRole('alert').textContent).toBe(peopleStrings.lastRole);
  });

  it('shows a new slip with its setup code until it is printed', async () => {
    const { changes, history } = await setup({
      members: [ME, member({ secondFactor: false, reissuable: true })],
    });
    await manage();
    await press(memberStrings.reissue);
    expect(screen.getByRole('dialog', { name: memberStrings.reissueTitle(PEER) })).toBeTruthy();
    await press(memberStrings.reissue);
    expect(changes.map(({ call }) => call)).toEqual([`POST /admins/${id(2)}/reissue`]);
    expect(history.path()).toBe('/people/new');
    // On the screen and on the sheet for the printer.
    expect(screen.getAllByText(SETUP)).toHaveLength(2);
    expect(screen.getAllByText(PASSWORD)).toHaveLength(2);
    expect(screen.getByText(peopleStrings.shownOnceByHand)).toBeTruthy();
    // Leaving now would lose both.
    await click(button(adminStrings.done));
    expect(history.path()).toBe('/people/new');
    expect(screen.getByRole('dialog', { name: peopleStrings.leaveTitle })).toBeTruthy();
    await press(peopleStrings.backToSlips);
    fireEvent(window, new Event('afterprint'));
    await click(button(adminStrings.done));
    expect(history.path()).toBe('/settings');
    expect(screen.queryByText(SETUP)).toBeNull();
  });
});

describe('adding a new person', () => {
  it('sends the name once it was checked, and shows the slip with the setup code', async () => {
    const { changes, history } = await setup();
    await click(button(adminStrings.addMember));
    expect(dialog().getByText(memberStrings.warning)).toBeTruthy();
    await noViolation();
    await fillNew();
    await press(memberStrings.add);
    expect(changes).toMatchObject([
      { call: 'POST /admins', body: { fullName: NAME, gender: 'female' } },
    ]);
    expect(history.path()).toBe('/people/new');
    expect(screen.getAllByText(SETUP)).toHaveLength(2);
    await noViolation();
  });

  it('sends nothing without a name and a gender', async () => {
    const { changes } = await setup();
    await click(button(adminStrings.addMember));
    await press(memberStrings.add);
    expect(dialog().getByText(peopleStrings.nameMissing)).toBeTruthy();
    expect(dialog().getByText(peopleStrings.genderMissing)).toBeTruthy();
    expect(changes).toEqual([]);
  });

  it('asks about someone of the same name first', async () => {
    const { changes } = await setup({
      same: [{ personId: id(8), fullName: NAME, student: false, children: [], roles: ['teacher'] }],
    });
    await click(button(adminStrings.addMember));
    await fillNew();
    await press(memberStrings.add);
    expect(dialog().getByRole('alert').textContent).toContain(NAME);
    expect(changes).toEqual([]);
    await press(peopleStrings.anotherPerson);
    expect(changes.map(({ call }) => call)).toEqual(['POST /admins']);
  });

  it('asks for the admin’s password, and still says what an admin can see', async () => {
    let tries = 0;
    const { api, changes } = await setup({
      answer: () => {
        tries += 1;
        return tries === 1 ? problem(403, 'reauth_required') : undefined;
      },
    });
    api.reauth.mockResolvedValue(ok({} as never));
    await click(button(adminStrings.addMember));
    await fillNew();
    await press(memberStrings.add);
    expect(dialog().getByText(memberStrings.warning)).toBeTruthy();
    fireEvent.change(dialog().getByLabelText(adminStrings.currentPassword), {
      target: { value: 'a synthetic password' },
    });
    await press(memberStrings.add);
    // The same person both times.
    expect(changes[1]?.body).toEqual(changes[0]?.body);
    expect(screen.getAllByText(SETUP)).toHaveLength(2);
  });

  it('says where to go on when an earlier try had arrived, and reads the list again', async () => {
    const { reads } = await setup({ answer: () => problem(409, 'already_exists') });
    await click(button(adminStrings.addMember));
    await fillNew();
    await press(memberStrings.add);
    expect(dialog().getByText(memberStrings.exists)).toBeTruthy();
    await press(strings.shell.cancel);
    expect(reads()).toBe(2);
  });

  it('is offered with the other kinds of people', async () => {
    const { changes, history } = await setup({ path: '/people' });
    await click(button(peopleStrings.add));
    await press(new RegExp(`^${adminStrings.roleNames.admin}`));
    await fillNew();
    await press(memberStrings.add);
    expect(changes.map(({ call }) => call)).toEqual(['POST /admins']);
    expect(history.path()).toBe('/people/new');
    expect(screen.getAllByText(SETUP)).toHaveLength(2);
  });
});

describe('an existing account', () => {
  const TEACHER = 'معلم 1';
  const people = [
    listed(2, PEER),
    listed(5, TEACHER),
    listed(6, 'معلم 2', { awaitingFirstSignIn: true }),
    listed(7, 'معلم 3', { status: 'disabled' }),
  ];

  it('is chosen among the accounts in use, and never an admin or an unused one', async () => {
    await setup({ people });
    await click(button(adminStrings.addMember));
    await press(memberStrings.ways.existing);
    expect(dialog().queryByRole('button', { name: new RegExp(PEER) })).toBeNull();
    const usable = (name: string) =>
      !dialog().getByRole<HTMLButtonElement>('button', { name: new RegExp(name) }).disabled;
    expect([usable(TEACHER), usable('معلم 2'), usable('معلم 3')]).toEqual([true, false, false]);
    await noViolation();
  });

  it('becomes an admin after a question, and the code is shown until «تم»', async () => {
    const { changes, reads } = await setup({ people });
    await click(button(adminStrings.addMember));
    await press(memberStrings.ways.existing);
    await press(new RegExp(TEACHER));
    expect(
      screen.getByRole('dialog', { name: memberStrings.promoteTitle(isolate(TEACHER)) }),
    ).toBeTruthy();
    expect(
      dialog().getByText(`${memberStrings.warning} ${memberStrings.sessionsEnd}`),
    ).toBeTruthy();
    expect(changes).toEqual([]);
    await press(memberStrings.add);
    expect(changes.map(({ call }) => call)).toEqual([`POST /admins/${id(5)}/promote`]);
    expect(dialog().getByText(SETUP)).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    await settle();
    expect(dialog().getByText(SETUP)).toBeTruthy();
    const before = reads();
    await press(adminStrings.done);
    expect(screen.queryByText(SETUP)).toBeNull();
    expect(reads()).toBe(before + 1);
  });
});

it('an admin who changes their own roles is told that it signs them out', async () => {
  await setup({ path: `/people/${SELF}` });
  await click(button(adminStrings.roleNames.parent));
  expect(dialog().getByText(peopleStrings.ownAccount)).toBeTruthy();
});
