// A student's parents in the admin's layout, over the real API wrapper and a fake network (T1.3b): who is
// chosen, what the question names before a child is shown to someone, and the refusals. Synthetic people only.
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { beforeAll, describe, expect, it } from 'vitest';
import { createApi } from '../../../platform/api/client.ts';
import { isolate } from '../../../platform/i18n/format.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { settle } from '../../../testing/settle.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import AdminLayout from '../layout.tsx';
import { adminStrings } from '../strings.ts';
import type { PeopleList, PersonPage, Relative } from './people-api.ts';
import { peopleStrings } from './strings.ts';

// Loaded before the first test: a page still loading its code looks at rest, and a busy computer loads slowly.
beforeAll(async () => {
  await Promise.all([
    import('./pages.tsx'),
    import('./add.tsx'),
    import('./account-sheets.tsx'),
    import('./guardian-sheets.tsx'),
  ]);
});

const id = (n: number) => String(n).repeat(32);
const CHILD = 'أحمد';
const relative = (n: number): Relative => ({ personId: id(n), fullName: `ولي أمر ${n}` });
const listed = (n: number, change: Partial<PeopleList['people'][number]> = {}) => ({
  ...relative(n),
  children: [],
  account: { status: 'active', awaitingFirstSignIn: false, withoutPush: true },
  ...change,
});
const student = (guardians: readonly Relative[] = []): PersonPage => ({
  personId: id(1),
  fullName: CHILD,
  gender: 'male',
  version: 1,
  student: true,
  guardians: [...guardians],
  children: [],
  enrollments: [],
  account: null,
});
const problem = (status: number, code: string) =>
  Response.json(
    { status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );

/** A server with one person's page and these parents; `answer` may speak first. */
async function setup(
  person: PersonPage,
  path = `/people/${person.personId}`,
  answer: (call: string) => Response | undefined = () => undefined,
  parents:
    | readonly unknown[]
    | ((body: Record<string, unknown>) => Response | Promise<Response>) = [
    listed(2, { children: ['زيد'] }),
    listed(3),
  ],
  same: readonly unknown[] = [],
) {
  let guardians = person.guardians;
  const changes: { call: string; body: Record<string, unknown> }[] = [];
  const searches: Record<string, unknown>[] = [];
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname } = new URL(asked.url);
    const text = await asked.text();
    const body = text === '' ? {} : (JSON.parse(text) as Record<string, unknown>);
    const call = `${asked.method} ${pathname}`;
    if (pathname.endsWith('/search')) {
      searches.push(body);
      if (typeof parents === 'function' && body['list'] === 'parents') return parents(body);
      const people = typeof parents !== 'function' && body['list'] === 'parents' ? parents : [];
      return Response.json({ total: people.length, awaitingFirstSignIn: 0, people });
    }
    if (pathname.endsWith('/same-name')) return Response.json({ people: same });
    if (pathname.endsWith('/sections')) return Response.json({ sections: [] });
    if (asked.method === 'GET') return Response.json({ ...person, guardians });
    changes.push({ call, body });
    const special = answer(call);
    if (special !== undefined) return special;
    if (asked.method === 'POST') {
      return Response.json(
        {
          personId: body['personId'],
          fullName: body['fullName'],
          loginCode: '48217360',
          temporaryPassword: 'abcd-efgh-jkmn',
          expiresAt: 0,
        },
        { status: 201 },
      );
    }
    const guardian = pathname.slice(-32);
    guardians = guardians.filter(({ personId }) => personId !== guardian);
    if (asked.method === 'PUT') guardians = [...guardians, relative(Number(guardian[0]))];
    return new Response(null, { status: 204 });
  }) as typeof fetch);
  const api = { ...fakeApi(), request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory(path);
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
          onChunkFailure={() => false}
          holdUpdates={() => () => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await settle();
  return { changes, searches, history };
}

const dialog = () => within(screen.getByRole('dialog'));
const click = async (element: Element) => {
  (element as HTMLElement).focus();
  fireEvent.click(element);
  await settle();
};
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const pick = async (n: number) =>
  click(dialog().getByRole('button', { name: new RegExp(`ولي أمر ${n}`) }));
const LINK_2 = `PUT /api/admin/students/${id(1)}/guardians/${id(2)}`;

const pageOf = (people: readonly unknown[], total = people.length) =>
  Response.json({ total, awaitingFirstSignIn: 0, people });
/** Two parents of one name, told apart by their children. */
const TWINS = [
  listed(2, { fullName: 'محمد أحمد', children: ['زيد'] }),
  listed(3, { fullName: 'محمد أحمد', children: ['ليلى'] }),
];

describe('a student’s page', () => {
  it('links a parent after a question that names both and says what the parent will see', async () => {
    const { changes } = await setup(student());
    await click(button(peopleStrings.linkParent));
    // The children tell two parents of one name apart.
    expect(dialog().getByRole('button', { name: /ولي أمر 2/ }).textContent).toContain('زيد');
    await pick(2);
    expect(changes).toEqual([]);
    expect(
      dialog().getByText(peopleStrings.linkBody(isolate('ولي أمر 2'), isolate(CHILD))),
    ).toBeTruthy();
    await click(dialog().getByRole('button', { name: peopleStrings.linkConfirm }));
    expect(changes.map(({ call }) => call)).toEqual([LINK_2]);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('link', { name: 'ولي أمر 2' }).getAttribute('href')).toBe(
      `/people/${id(2)}`,
    );
  });

  it('shows in the question which of two parents of one name was chosen', async () => {
    const { changes } = await setup(student(), undefined, undefined, TWINS);
    await click(button(peopleStrings.linkParent));
    await click(dialog().getByRole('button', { name: /ليلى/ }));
    expect(dialog().getByText(isolate('ليلى'))).toBeTruthy();
    expect(dialog().queryByText(isolate('زيد'))).toBeNull();
    await click(dialog().getByRole('button', { name: peopleStrings.linkConfirm }));
    expect(changes.map(({ call }) => call)).toEqual([
      `PUT /api/admin/students/${id(1)}/guardians/${id(3)}`,
    ]);
  });

  it('lets nobody choose a row of an earlier search', async () => {
    const { changes } = await setup(student(), undefined, undefined, (body) =>
      body['search'] === '' ? pageOf([listed(2)]) : new Promise<Response>(() => undefined),
    );
    await click(button(peopleStrings.linkParent));
    fireEvent.change(dialog().getByLabelText(peopleStrings.search), { target: { value: 'سعيد' } });
    const row = () => dialog().getByRole<HTMLButtonElement>('button', { name: /ولي أمر 2/ });
    await waitFor(() => expect(row().disabled).toBe(true));
    fireEvent.click(row());
    await settle();
    expect(dialog().queryByText(peopleStrings.linkTitle)).toBeNull();
    expect(changes).toEqual([]);
  });

  it('says that nobody else is left when every parent is linked, not that there are none', async () => {
    await setup(student([relative(2)]), undefined, undefined, [listed(2)]);
    await click(button(peopleStrings.linkParent));
    expect(dialog().getByRole('status').textContent).toBe(peopleStrings.noOtherParent);
  });

  it('says so when there are no parents at all', async () => {
    await setup(student(), undefined, undefined, []);
    await click(button(peopleStrings.linkParent));
    expect(dialog().getByRole('status').textContent).toBe(peopleStrings.empty.parents);
  });

  it('moves the focus to the first new parent that can be chosen after showing more', async () => {
    await setup(student(), undefined, undefined, (body) =>
      body['offset'] === 0
        ? pageOf([listed(2)], 4)
        : pageOf(
            [
              listed(3, {
                account: { status: 'disabled', awaitingFirstSignIn: false, withoutPush: false },
              }),
              listed(4),
              listed(5),
            ],
            4,
          ),
    );
    await click(button(peopleStrings.linkParent));
    await click(dialog().getByRole('button', { name: peopleStrings.more }));
    expect(dialog().queryByRole('button', { name: peopleStrings.more })).toBeNull();
    expect(document.activeElement).toBe(dialog().getByRole('button', { name: /ولي أمر 4/ }));
  });

  it('does not offer the parents already linked, nor a disabled account', async () => {
    await setup(student([relative(2)]), undefined, undefined, [
      listed(2),
      listed(3, {
        account: { status: 'disabled', awaitingFirstSignIn: false, withoutPush: false },
      }),
      listed(4),
    ]);
    await click(button(peopleStrings.linkParent));
    expect(dialog().queryByRole('button', { name: /ولي أمر 2/ })).toBeNull();
    const disabled = dialog().getByRole<HTMLButtonElement>('button', { name: /ولي أمر 3/ });
    expect(disabled.disabled).toBe(true);
    expect(disabled.textContent).toContain(peopleStrings.disabled);
    expect(dialog().getByRole<HTMLButtonElement>('button', { name: /ولي أمر 4/ }).disabled).toBe(
      false,
    );
  });

  it('says why a parent could not be linked, and reads the page again', async () => {
    await setup(student(), undefined, () => problem(409, 'guardian_unavailable'));
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(dialog().getByRole('button', { name: peopleStrings.linkConfirm }));
    expect(dialog().getByRole('alert').textContent).toBe(peopleStrings.parentUnavailable);
  });

  it('asks for the admin’s password when the server wants it', async () => {
    await setup(student(), undefined, () => problem(403, 'reauth_required'));
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(dialog().getByRole('button', { name: peopleStrings.linkConfirm }));
    expect(dialog().getByText(adminStrings.ownPassword)).toBeTruthy();
    // What the change does stays in view while the password is typed.
    expect(dialog().getByText(/سيرى/)).toBeTruthy();
  });

  it('unlinks the parent whose button was pressed, after a question that names both', async () => {
    const { changes } = await setup(student([relative(2), relative(3)]));
    await click(button(peopleStrings.unlinkNamed(isolate('ولي أمر 3'))));
    expect(screen.getByRole('heading', { name: /إلغاء ربط/ }).textContent).toBe(
      peopleStrings.unlinkTitle(isolate('ولي أمر 3'), CHILD),
    );
    await click(dialog().getByRole('button', { name: peopleStrings.unlink }));
    expect(changes.map(({ call }) => call)).toEqual([
      `DELETE /api/admin/students/${id(1)}/guardians/${id(3)}`,
    ]);
    expect(screen.queryByRole('link', { name: 'ولي أمر 3' })).toBeNull();
    expect(screen.getByRole('link', { name: 'ولي أمر 2' })).toBeTruthy();
  });

  it('has no axe violation, with the choice of a parent open', async () => {
    await setup(student([relative(3)]));
    await click(button(peopleStrings.linkParent));
    const { violations } = await axe.run(document.body, {
      rules: { 'color-contrast': { enabled: false }, region: { enabled: false } },
    });
    expect(violations).toEqual([]);
  });
});

describe('a parent’s page', () => {
  const parent: PersonPage = {
    ...student(),
    student: false,
    children: [{ personId: id(7), fullName: 'زيد' }],
    account: {
      loginCode: '48217360',
      status: 'active',
      awaitingFirstSignIn: false,
      push: false,
      roles: ['parent', 'teacher'],
    },
  };

  it('lists the children, and keeps the parent role while there are any', async () => {
    const { changes } = await setup(parent);
    expect(screen.getByRole('link', { name: 'زيد' }).getAttribute('href')).toBe(`/people/${id(7)}`);
    await click(button(adminStrings.roleNames.parent));
    expect(screen.getByRole('alert').textContent).toBe(peopleStrings.linkedRole);
    await click(button(adminStrings.roleNames.teacher));
    expect(dialog().getByRole('button', { name: peopleStrings.revoke })).toBeTruthy();
    expect(changes).toEqual([]);
  });

  it('offers to add a child beside a new slip', async () => {
    await setup(parent, undefined, (call) =>
      call.endsWith('/reset-password')
        ? Response.json({
            personId: parent.personId,
            fullName: CHILD,
            loginCode: '48217360',
            temporaryPassword: 'abcd-efgh-jkmn',
            expiresAt: 0,
          })
        : undefined,
    );
    await click(button(peopleStrings.newPassword));
    await click(dialog().getByRole('button', { name: peopleStrings.resetConfirm }));
    expect(button(peopleStrings.addChild)).toBeTruthy();
  });

  it('says so when a child was linked meanwhile', async () => {
    await setup({ ...parent, children: [] }, undefined, () => problem(409, 'role_in_use'));
    await click(button(adminStrings.roleNames.parent));
    await click(dialog().getByRole('button', { name: peopleStrings.revoke }));
    expect(dialog().getByRole('alert').textContent).toBe(peopleStrings.linkedRole);
  });
});

describe('a new student', () => {
  const openForm = async () => {
    await click(button(peopleStrings.add));
    await click(button(new RegExp(`^${peopleStrings.kind.student}`)));
  };
  const fill = async () => {
    fireEvent.change(screen.getByLabelText(peopleStrings.fullName), { target: { value: CHILD } });
    await click(button(peopleStrings.genders.male));
  };

  it('is saved with the chosen parents, after a question that names them all', async () => {
    const { changes, history } = await setup(student(), '/people');
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(button(peopleStrings.anotherParent));
    expect(dialog().queryByRole('button', { name: /ولي أمر 2/ })).toBeNull();
    await pick(3);
    await click(button(peopleStrings.saveStudent));
    expect(changes).toEqual([]);
    expect(
      dialog().getByText(
        peopleStrings.saveBody(`${isolate('ولي أمر 2')} و${isolate('ولي أمر 3')}`, isolate(CHILD)),
      ),
    ).toBeTruthy();
    await click(dialog().getByRole('button', { name: adminStrings.save }));
    expect(changes).toMatchObject([
      { call: 'POST /api/admin/students', body: { fullName: CHILD, guardianIds: [id(2), id(3)] } },
    ]);
    expect(history.path()).toBe('/people');
  });

  it('asks about the parents also after the question about a person of the same name', async () => {
    const twin = {
      personId: id(8),
      fullName: CHILD,
      student: false,
      children: ['زيد', 'ليلى'],
      roles: ['parent'],
    };
    const { changes } = await setup(student(), '/people', undefined, undefined, [twin]);
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(button(peopleStrings.saveStudent));
    // The children say who that person is.
    expect(screen.getByRole('alert').textContent).toContain(
      peopleStrings.childrenNamed(`${isolate('زيد')}، ${isolate('ليلى')}`),
    );
    await click(button(peopleStrings.anotherPerson));
    expect(changes).toEqual([]);
    expect(dialog().getByText(peopleStrings.saveTitle(isolate(CHILD)))).toBeTruthy();
    await click(dialog().getByRole('button', { name: adminStrings.save }));
    expect(changes).toMatchObject([{ body: { guardianIds: [id(2)] } }]);
  });

  it('shows in the form and in the question which of two parents of one name was chosen', async () => {
    await setup(student(), '/people', undefined, TWINS);
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await click(dialog().getByRole('button', { name: /ليلى/ }));
    expect(screen.getByText(isolate('ليلى'))).toBeTruthy();
    await click(button(peopleStrings.saveStudent));
    expect(dialog().getByText(isolate('ليلى'))).toBeTruthy();
    expect(dialog().queryByText(isolate('زيد'))).toBeNull();
  });

  it('takes four parents at most, and keeps the focus when the button goes', async () => {
    await setup(
      student(),
      '/people',
      undefined,
      [2, 3, 4, 5, 6].map((n) => listed(n)),
    );
    await openForm();
    for (const n of [2, 3, 4, 5]) {
      await click(button(n === 2 ? peopleStrings.linkParent : peopleStrings.anotherParent));
      await pick(n);
    }
    expect(screen.queryByRole('button', { name: peopleStrings.anotherParent })).toBeNull();
    expect(document.activeElement?.textContent).toBe(peopleStrings.guardian);
  });

  it('says to check the parents when an earlier try had arrived', async () => {
    await setup(student(), '/people', () => problem(409, 'already_exists'));
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(button(peopleStrings.saveStudent));
    await click(dialog().getByRole('button', { name: adminStrings.save }));
    expect(screen.getByText(enrollmentStrings.studentExists)).toBeTruthy();
  });

  it('is not offered beside a teacher’s slip', async () => {
    await setup(student(), '/people');
    await click(button(peopleStrings.add));
    await click(button(new RegExp(`^${peopleStrings.kind.teacher}`)));
    await fill();
    await click(button(peopleStrings.createAccount));
    expect(button(peopleStrings.print)).toBeTruthy();
    expect(screen.queryByRole('button', { name: peopleStrings.addChild })).toBeNull();
  });

  it('goes without a removed parent, and without a question when none is left', async () => {
    const { changes } = await setup(student(), '/people');
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(button(peopleStrings.removeNamed(isolate('ولي أمر 2'))));
    expect(document.activeElement?.textContent).toBe(peopleStrings.guardian);
    await click(button(peopleStrings.saveStudent));
    expect(changes).toMatchObject([{ body: { guardianIds: [] } }]);
  });

  it('keeps the form, and says why, when a parent can no longer be linked', async () => {
    await setup(student(), '/people', () => problem(409, 'guardian_unavailable'));
    await openForm();
    await fill();
    await click(button(peopleStrings.linkParent));
    await pick(2);
    await click(button(peopleStrings.saveStudent));
    await click(dialog().getByRole('button', { name: adminStrings.save }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('alert').textContent).toBe(peopleStrings.parentsUnavailable);
    expect(button(peopleStrings.removeNamed(isolate('ولي أمر 2')))).toBeTruthy();
  });

  it('starts with the parent whose slip was just made', async () => {
    const { changes } = await setup(student(), '/people');
    await click(button(peopleStrings.add));
    await click(button(new RegExp(`^${peopleStrings.kind.parent}`)));
    fireEvent.change(screen.getByLabelText(peopleStrings.fullName), {
      target: { value: 'ولي أمر جديد' },
    });
    await click(button(peopleStrings.genders.male));
    await click(button(peopleStrings.createAccount));
    const made = changes[0]?.body['personId'];
    await click(button(peopleStrings.addChild));
    await fill();
    await click(button(peopleStrings.saveStudent));
    await click(dialog().getByRole('button', { name: adminStrings.save }));
    expect(changes[1]?.body).toMatchObject({ guardianIds: [made] });
  });
});

it('the lists name a parent’s children, and find the students without a parent', async () => {
  const { searches } = await setup(student(), '/people');
  await click(button(peopleStrings.withoutGuardian));
  expect(searches.at(-1)).toMatchObject({ list: 'students', withoutGuardian: true });
  await click(button(peopleStrings.kinds.parents));
  expect(searches.at(-1)).toMatchObject({ list: 'parents', withoutGuardian: false });
  expect(screen.queryByRole('button', { name: peopleStrings.withoutGuardian })).toBeNull();
  expect(screen.getByRole('link', { name: /ولي أمر 2/ }).textContent).toContain('زيد');
});
