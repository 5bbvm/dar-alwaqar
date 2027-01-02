// The people pages in the admin's layout, over the real API wrapper and a fake network (T1.3a): what is
// asked, what shows, and that a name never reaches an address. Synthetic people only.
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApi, type Schemas } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import AdminLayout from '../layout.tsx';
import { adminStrings } from '../strings.ts';
import { SEARCH_DELAY_MS } from './paging.ts';
import type { PeopleList, PersonPage } from './people-api.ts';
import { peopleStrings } from './strings.ts';

const ADMIN_ID = 'a'.repeat(32);
const id = (n: number) => n.toString(16).padStart(32, '0');
type Row = PeopleList['people'][number];
const child = (n: number): Row => ({
  personId: id(n),
  fullName: `طالب ${n}`,
  children: [],
  section: null,
  account: null,
});
const adult = (n: number, account: Partial<NonNullable<Row['account']>> = {}): Row => ({
  personId: id(n),
  fullName: `ولي أمر ${n}`,
  children: [],
  section: null,
  account: { status: 'active', awaitingFirstSignIn: false, withoutPush: false, ...account },
});
const page = (people: Row[], rest: Partial<PeopleList> = {}): PeopleList => ({
  total: people.length,
  awaitingFirstSignIn: 0,
  withoutPush: 0,
  people,
  ...rest,
});
type Body = Schemas['ListPeopleRequest'];
type Answer = object | number | Promise<Response>;

const respond = (answer: Answer): Response | Promise<Response> => {
  if (answer instanceof Promise) return answer;
  if (typeof answer === 'object') return Response.json(answer);
  const code = answer === 404 ? 'not_found' : 'internal_error';
  return Response.json(
    { status: answer, code, requestId: 'r'.repeat(32) },
    { status: answer, headers: { 'content-type': 'application/problem+json' } },
  );
};

function setup(path: string, network: (body: Body | null, url: string) => Answer) {
  const sent: { url: string; body: Body | null }[] = [];
  const real = createApi('https://app.example', () => undefined, (async (request: Request) => {
    const text = await request.text();
    const body = text === '' ? null : (JSON.parse(text) as Body);
    sent.push({ url: request.url, body });
    return respond(network(body, request.url));
  }) as typeof fetch);
  const api = { ...fakeApi(), request: real.request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory(path);
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={{
            personId: ADMIN_ID,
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
          onChunkFailure={() => false}
          holdUpdates={() => () => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  return { history, sent };
}

const main = () => within(screen.getByRole('main'));
const button = (name: string) => main().getByRole('button', { name });
const click = async (element: Element) => {
  fireEvent.click(element);
  await settle();
};
const field = () => main().getByLabelText<HTMLInputElement>(peopleStrings.search);
const names = () =>
  main()
    .queryAllByRole('link')
    .map((link) => link.querySelector('bdi')?.textContent);
async function search(text: string) {
  fireEvent.change(field(), { target: { value: text } });
  await act(() => new Promise((resolve) => setTimeout(resolve, SEARCH_DELAY_MS + 50)));
  await settle();
}

// The pages load on demand: once here, so no test waits for the import.
beforeEach(async () => {
  await import('./pages.tsx');
});
afterEach(() => vi.restoreAllMocks());

describe('the lists', () => {
  it('open on the students, and say so when there are none', async () => {
    const { sent } = setup('/people', () => page([]));
    expect(await screen.findByText(peopleStrings.empty.students)).toBeTruthy();
    expect(sent.map(({ body }) => body)).toEqual([
      {
        list: 'students',
        search: '',
        awaitingFirstSignIn: false,
        withoutGuardian: false,
        withoutSection: false,
        offset: 0,
      },
    ]);
    expect(button(peopleStrings.kinds.students).getAttribute('aria-pressed')).toBe('true');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });

  it('show another list with what its accounts need, never the last list’s rows', async () => {
    let answer: (response: Response) => void = () => undefined;
    setup('/people', (body) =>
      body?.list === 'students' ? page([child(1)]) : new Promise((resolve) => (answer = resolve)),
    );
    await screen.findByText('طالب 1');
    await click(button(peopleStrings.kinds.parents));
    expect(names()).toEqual([]);
    await act(async () =>
      answer(
        Response.json(
          page([
            adult(1),
            adult(2, { awaitingFirstSignIn: true }),
            adult(3, { status: 'disabled' }),
            adult(4, { withoutPush: true }),
          ]),
        ),
      ),
    );
    await settle();
    const rows = main()
      .getAllByRole('link')
      .map((link) => link.textContent);
    expect(rows).toEqual([
      'ولي أمر 1',
      `ولي أمر 2${peopleStrings.awaiting}`,
      `ولي أمر 3${peopleStrings.disabled}`,
      `ولي أمر 4${peopleStrings.withoutPush}`,
    ]);
  });

  it('search once typing pauses, in the body and never in an address, keeping the old rows', async () => {
    const { sent, history } = setup('/people', (body) =>
      page(
        body?.search === '' ? [child(1), child(2)] : body?.search === 'طالب 2' ? [child(2)] : [],
      ),
    );
    await screen.findByText('طالب 1');
    fireEvent.change(field(), { target: { value: 'طا' } });
    fireEvent.change(field(), { target: { value: 'طالب' } });
    expect(names()).toHaveLength(2);
    await search(' طالب 2 ');
    expect(names()).toEqual(['طالب 2']);
    expect(sent.map(({ body }) => body?.search)).toEqual(['', 'طالب 2']);
    await search('لا أحد');
    expect(main().getByRole('status').textContent).toBe(peopleStrings.noMatch);
    expect(sent.every(({ url }) => url === 'https://app.example/api/admin/people/search')).toBe(
      true,
    );
    expect(history.moves).toEqual([]);
  });

  it('show more on request, and someone read twice only once', async () => {
    const first = Array.from({ length: 50 }, (_, n) => child(n));
    const { sent } = setup('/people', (body) =>
      body?.offset === 0 ? page(first, { total: 52 }) : page([child(49), child(50)], { total: 52 }),
    );
    await screen.findByText('طالب 0');
    button(peopleStrings.more).focus();
    await click(button(peopleStrings.more));
    expect(sent.at(-1)?.body?.offset).toBe(50);
    expect(names()).toHaveLength(51);
    expect(document.activeElement?.textContent).toContain('طالب 50');
    expect(main().queryByRole('button', { name: peopleStrings.more })).toBeNull();
  });

  it('leave the focus with someone who went on to search while more was loading', async () => {
    let answer: (response: Response) => void = () => undefined;
    setup('/people', (body) =>
      body?.offset === 0
        ? page([child(1)], { total: 2 })
        : new Promise((resolve) => (answer = resolve)),
    );
    await screen.findByText('طالب 1');
    button(peopleStrings.more).focus();
    await click(button(peopleStrings.more));
    field().focus();
    await act(async () => answer(Response.json(page([child(2)], { total: 2 }))));
    await settle();
    expect(names()).toEqual(['طالب 1', 'طالب 2']);
    expect(document.activeElement).toBe(field());
  });

  it('keep what was read when the next page fails, and try it again', async () => {
    let failing = true;
    setup('/people', (body) => {
      if (body?.offset === 0) return page([child(1)], { total: 2 });
      return failing ? 500 : page([child(2)], { total: 2 });
    });
    await screen.findByText('طالب 1');
    await click(button(peopleStrings.more));
    expect(main().getByRole('alert').textContent).toContain(strings.errors.unexpected);
    expect(names()).toEqual(['طالب 1']);
    failing = false;
    await click(button(strings.errors.retry));
    expect(names()).toEqual(['طالب 1', 'طالب 2']);
    expect(main().queryByRole('alert')).toBeNull();
  });

  it('never call a list empty because a search was', async () => {
    let hold = false;
    let answer: (response: Response) => void = () => undefined;
    setup('/people', (body) => {
      if (body?.search !== '') return page([]);
      return hold ? new Promise((resolve) => (answer = resolve)) : page([child(1)]);
    });
    await screen.findByText('طالب 1');
    await search('لا أحد');
    expect(main().getByText(peopleStrings.noMatch)).toBeTruthy();
    hold = true;
    await search('');
    expect(main().queryByText(peopleStrings.empty.students)).toBeNull();
    await act(async () => answer(Response.json(page([child(1)]))));
    await screen.findByText('طالب 1');
    expect(main().getByRole('status').textContent).toBe('');
  });

  it('keep the focus on the filter while the list loads again', async () => {
    let hold = false;
    setup('/people', (body) =>
      body?.list === 'students'
        ? page([])
        : hold
          ? new Promise(() => undefined)
          : page([adult(1)], { awaitingFirstSignIn: 1 }),
    );
    await screen.findByText(peopleStrings.empty.students);
    await click(button(peopleStrings.kinds.parents));
    const filter = button(peopleStrings.awaitingCount(1));
    await click(filter);
    filter.focus();
    hold = true;
    await click(filter);
    expect(document.activeElement).toBe(filter);
    expect(filter.isConnected).toBe(true);
    expect(filter.getAttribute('aria-pressed')).toBe('false');
  });

  it('say why a list failed to load, and read it again', async () => {
    let failing = true;
    setup('/people', () => (failing ? 500 : page([child(1)])));
    expect((await main().findByRole('alert')).textContent).toContain('r'.repeat(32));
    failing = false;
    await click(button(strings.errors.retry));
    expect(names()).toEqual(['طالب 1']);
  });

  it('narrow to the accounts awaiting a first sign-in, until none is left', async () => {
    let waiting = 1;
    const { sent } = setup('/people', (body) =>
      body?.list === 'students'
        ? page([])
        : page(body?.awaitingFirstSignIn === true && waiting === 0 ? [] : [adult(1)], {
            awaitingFirstSignIn: waiting,
          }),
    );
    await screen.findByText(peopleStrings.empty.students);
    await click(button(peopleStrings.kinds.parents));
    waiting = 0;
    await click(button(peopleStrings.awaitingCount(1)));
    expect(sent.some(({ body }) => body?.awaitingFirstSignIn === true)).toBe(true);
    // Nobody is left: the filter goes by itself and the whole list is back.
    await screen.findByRole('link', { name: 'ولي أمر 1' });
    expect(sent.at(-1)?.body?.awaitingFirstSignIn).toBe(false);
    expect(names()).toEqual(['ولي أمر 1']);
    expect(main().queryByRole('button', { name: /لم يدخل/ })).toBeNull();
  });

  it('narrow to the parents without notifications, one filter at a time, until none is left', async () => {
    let silent = 2;
    const { sent } = setup('/people', (body) =>
      body?.list === 'students'
        ? page([])
        : page(
            body?.withoutPush === true
              ? silent === 0
                ? []
                : [adult(2, { withoutPush: true })]
              : body?.awaitingFirstSignIn === true
                ? [adult(3, { awaitingFirstSignIn: true })]
                : [adult(1)],
            { awaitingFirstSignIn: 1, withoutPush: silent },
          ),
    );
    await screen.findByText(peopleStrings.empty.students);
    await click(button(peopleStrings.kinds.parents));
    const pressed = (name: string) => button(name).getAttribute('aria-pressed');
    const [push, awaiting] = [peopleStrings.withoutPushCount(2), peopleStrings.awaitingCount(1)];
    await click(button(push));
    expect(names()).toEqual(['ولي أمر 2']);
    expect([pressed(push), pressed(awaiting)]).toEqual(['true', 'false']);
    await click(button(awaiting));
    expect(names()).toEqual(['ولي أمر 3']);
    expect([pressed(push), pressed(awaiting)]).toEqual(['false', 'true']);
    expect(sent.at(-1)?.body).toMatchObject({ awaitingFirstSignIn: true });
    expect(sent.at(-1)?.body).not.toHaveProperty('withoutPush');
    await click(button(push));
    expect(sent.at(-1)?.body).toMatchObject({ awaitingFirstSignIn: false, withoutPush: true });
    expect([pressed(push), pressed(awaiting)]).toEqual(['true', 'false']);
    await click(button(push));
    silent = 0;
    await click(button(push));
    // Nobody is left: the filter goes by itself and the whole list is back.
    await screen.findByRole('link', { name: 'ولي أمر 1' });
    expect(sent.at(-1)?.body).toMatchObject({ awaitingFirstSignIn: false });
    expect(sent.at(-1)?.body).not.toHaveProperty('withoutPush');
    expect(main().queryByRole('button', { name: /بلا إشعارات/ })).toBeNull();
  });
});

describe('one person', () => {
  const PERSON: PersonPage = {
    personId: id(1),
    fullName: 'ولي أمر 1',
    gender: 'female',
    version: 1,
    student: false,
    guardians: [],
    children: [],
    enrollments: [],
    account: {
      loginCode: '48217360',
      status: 'disabled',
      awaitingFirstSignIn: false,
      push: null,
      roles: ['teacher', 'parent'],
    },
  };
  const isList = (url: string) => url.endsWith('/search');

  it.each([
    [true, peopleStrings.pushOn],
    [false, peopleStrings.withoutPush],
    [null, null],
    // From a server before it.
    [undefined, null],
  ])('says whether the notifications reach them (%s)', async (push, text) => {
    const account = { ...PERSON.account, status: 'active', push };
    setup(`/people/${id(1)}`, () => ({ ...PERSON, account }));
    await screen.findByRole('heading', { level: 1, name: 'ولي أمر 1' });
    const shown = [peopleStrings.pushOn, peopleStrings.withoutPush].filter(
      (line) => screen.queryByText(line) !== null,
    );
    expect(shown).toEqual(text === null ? [] : [text]);
  });

  it('opens from the list with the code, the state and the roles; back finds the same list', async () => {
    const { history } = setup('/people', (body, url) =>
      isList(url) ? page(body?.list === 'parents' ? [adult(1)] : []) : PERSON,
    );
    await screen.findByText(peopleStrings.empty.students);
    await click(button(peopleStrings.kinds.parents));
    await search('ولي');
    await click(main().getByRole('link', { name: 'ولي أمر 1' }));
    expect(history.path()).toBe(`/people/${id(1)}`);
    const heading = await screen.findByRole('heading', { level: 1, name: 'ولي أمر 1' });
    expect(document.activeElement).toBe(heading);
    expect(main().getByText('4821 7360').getAttribute('aria-hidden')).toBe('true');
    expect(main().getByText(peopleStrings.disabled)).toBeTruthy();
    expect(
      main()
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual([adminStrings.roleNames.teacher, adminStrings.roleNames.parent]);
    expect(document.title).not.toContain('ولي أمر');

    await act(async () => history.push('/people'));
    expect(field().value).toBe('ولي');
    expect(button(peopleStrings.kinds.parents).getAttribute('aria-pressed')).toBe('true');
  });

  it('shows a student without an account, and an admin without a code', async () => {
    const { history } = setup(`/people/${id(1)}`, (_body, url) =>
      url.endsWith(id(1))
        ? { ...PERSON, fullName: 'طالب 1', student: true, account: null }
        : {
            ...PERSON,
            fullName: 'مشرف 1',
            account: { ...PERSON.account, status: 'active', loginCode: null, roles: ['admin'] },
          },
    );
    await screen.findByRole('heading', { name: 'طالب 1' });
    expect(main().queryByText(strings.login.code)).toBeNull();
    expect(main().getByText(adminStrings.roleNames.student)).toBeTruthy();
    await act(async () => history.push(`/people/${id(2)}`));
    await screen.findByRole('heading', { name: 'مشرف 1' });
    expect(main().queryByText(strings.login.code)).toBeNull();
  });

  it('says when nobody is there, and sends an address that names nobody to the list', async () => {
    const { history } = setup(`/people/${id(9)}`, (_body, url) => (isList(url) ? page([]) : 404));
    expect((await main().findByRole('alert')).textContent).toContain(strings.errors.notFound);
    await act(async () => history.push('/people/nobody'));
    expect(history.path()).toBe('/people');
  });
});

it('has no axe violation on a list (the e2e run audits a person too)', async () => {
  const options = {
    runOnly: { type: 'tag' as const, values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    rules: { 'color-contrast': { enabled: false } },
  };
  setup('/people', () => page([child(1)], { total: 60, awaitingFirstSignIn: 2 }));
  await screen.findByText('طالب 1');
  expect((await axe.run(document.body, options)).violations.map((v) => v.id)).toEqual([]);
});
