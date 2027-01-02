// The admin's home in the real layout (T1.5): the numbers and their words, the way to the students in no
// section, and today's sessions. Synthetic data only.
import { centerTime } from '@dar-alwaqar/shared';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type CurrentUser, createApi, type Schemas } from '../../../platform/api/client.ts';
import { strings } from '../../../platform/i18n/strings.ts';
import { RouterProvider } from '../../../platform/router/react.tsx';
import { fakeApi, ok } from '../../../testing/api.ts';
import { fakeInstall } from '../../../testing/install.ts';
import { createMemoryHistory } from '../../../testing/memory-history.ts';
import { fakePush } from '../../../testing/push.ts';
import { ToastProvider } from '../../../ui/toast.tsx';
import { enrollmentStrings } from '../enrollment/strings.ts';
import AdminLayout from '../layout.tsx';
import { homeStrings as text } from './strings.ts';

type Home = Schemas['AdminHome'];
// The missing attendance has its own tests (../attendance).
const NOTHING_MISSING = { sessions: [], older: 0 };
const ADMIN: CurrentUser = {
  personId: 'a'.repeat(32),
  fullName: 'مدير تجريبي',
  gender: null,
  activeRole: 'admin',
  roles: ['admin'],
  mustChangePassword: false,
};
const [DAWN, LIGHT] = ['b'.repeat(32), 'c'.repeat(32)];
const session = {
  startsMinute: 960,
  endsMinute: 1050,
  cancelled: false,
  submitted: false,
  absent: 0,
};
const HOME: Home = {
  now: centerTime('2027-01-04', 970),
  enrolledStudents: 98,
  studentsWithoutSection: 3,
  parents: 71,
  teachers: 7,
  activeSections: 6,
  today: {
    day: '2027-01-04',
    closure: null,
    sessions: [
      {
        ...session,
        sectionId: DAWN,
        sectionName: 'شعبة الفجر',
        teachers: ['معلم أول', 'معلم ثان'],
      },
      {
        ...session,
        sectionId: LIGHT,
        sectionName: 'شعبة النور',
        startsMinute: 1080,
        cancelled: true,
        submitted: false,
        absent: 0,
        teachers: [],
      },
    ],
  },
};

async function setup(answer: () => Response) {
  const searches: unknown[] = [];
  let reads = 0;
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    if (asked.url.endsWith('/api/admin/home')) {
      reads += 1;
      return answer();
    }
    if (asked.url.includes('/missing-attendance')) return Response.json(NOTHING_MISSING);
    if (asked.url.endsWith('/people/search')) {
      searches.push(await asked.json());
      return Response.json({ total: 0, awaitingFirstSignIn: 0, people: [] });
    }
    return new Promise(() => undefined);
  }) as typeof fetch);
  const api = { ...fakeApi(), request };
  api.notices.mockResolvedValue(ok({ notices: [], more: false }));
  const history = createMemoryHistory('/');
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <AdminLayout
          user={ADMIN}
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
  // Loaded or failed: a test that something is missing must not pass on the skeleton.
  await waitFor(() =>
    expect(
      screen.queryByRole('region', { name: text.today }) ??
        screen.queryByRole('button', { name: strings.errors.retry }),
    ).toBeTruthy(),
  );
  return { history, searches, reads: () => reads };
}
const main = () => within(screen.getByRole('main'));
const click = (element: Element) =>
  act(async () => {
    fireEvent.click(element);
  });
const violations = async () =>
  (await axe.run(screen.getByRole('main'), { rules: { 'color-contrast': { enabled: false } } }))
    .violations;
const shows = (change: Partial<Home>) => setup(() => Response.json({ ...HOME, ...change }));

describe('the numbers', () => {
  it('come from one request, each with its word', async () => {
    const { reads } = await shows({});
    const [numbers] = main().getAllByRole('list');
    expect(
      within(numbers as HTMLElement)
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
    ).toEqual(['98 طالبًا', '71 ولي أمر', '7 معلمين', '6 شعب']);
    expect(reads()).toBe(1);
    expect(await violations()).toEqual([]);
  });

  it('use the word each number asks for', () => {
    expect([0, 1, 2, 3, 11, 100].map(text.students)).toEqual([
      'طالب',
      'طالب',
      'طالبان',
      'طلاب',
      'طالبًا',
      'طالب',
    ]);
  });
});

describe('the students in no section', () => {
  it('open the list of them, and the next visit shows everyone', async () => {
    const { history, searches } = await shows({});
    expect(
      main().getByText(`${enrollmentStrings.students(3)} ${enrollmentStrings.none}`),
    ).toBeTruthy();
    await click(main().getByRole('link', { name: text.showWithoutSection }));
    expect(history.path()).toBe('/people');
    const filter = await main().findByRole('button', { name: enrollmentStrings.none });
    expect(filter.getAttribute('aria-pressed')).toBe('true');
    expect(searches).toMatchObject([{ list: 'students', withoutSection: true }]);

    await click(screen.getAllByRole('link', { name: strings.tabs.home })[0] as Element);
    await click(screen.getAllByRole('link', { name: strings.tabs.people })[0] as Element);
    await main().findByRole('button', { name: enrollmentStrings.none });
    expect(searches.at(-1)).toMatchObject({ list: 'students', withoutSection: false });
  });

  it.each([
    ['another page', '/settings'],
    ['the home', '/'],
  ])('are not chosen later, after leaving for %s before the list opened', async (_name, away) => {
    const { history, searches } = await shows({});
    // Two steps, and no wait between them: the page's code has not arrived yet.
    act(() => {
      fireEvent.click(main().getByRole('link', { name: text.showWithoutSection }));
    });
    act(() => history.push(away));
    expect(searches).toEqual([]);
    await act(async () => history.push('/people'));
    await main().findByRole('button', { name: enrollmentStrings.none });
    expect(searches).toMatchObject([{ withoutSection: false }]);
  });

  it('are not chosen here by opening the list in another tab', async () => {
    const { history, searches } = await shows({});
    const link = main().getByRole('link', { name: text.showWithoutSection });
    await act(async () => {
      fireEvent.click(link, { ctrlKey: true });
    });
    expect(history.path()).toBe('/');
    await act(async () => history.push('/people'));
    await main().findByRole('button', { name: enrollmentStrings.none });
    expect(searches).toMatchObject([{ withoutSection: false }]);
  });

  it('are not mentioned when there are none', async () => {
    await shows({ studentsWithoutSection: 0 });
    expect(main().queryByRole('link', { name: text.showWithoutSection })).toBeNull();
  });
});

describe("today's sessions", () => {
  // 16:10 on the day of the sessions.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: centerTime(HOME.today.day, 970) });
  });
  afterEach(() => {
    vi.useRealTimers();
  });
  const rows = () => within(main().getByRole('region', { name: text.today }));

  it('show the time, the teachers and what was cancelled, and lead to the section', async () => {
    const { history } = await shows({});
    const [dawn, light] = rows().getAllByRole('link');
    expect(dawn?.textContent).toBe('شعبة الفجر16:00 · معلم أول، معلم ثان');
    expect(light?.textContent).toBe(`شعبة النور18:00${text.cancelled}`);
    await click(dawn as Element);
    expect(history.path()).toBe(`/sections/${DAWN}`);
  });

  it('say what was sent and how many were absent, and which have not begun', async () => {
    const [dawn, light] = HOME.today.sessions.map((one) => ({ ...one, teachers: [] }));
    await shows({
      today: {
        ...HOME.today,
        sessions: [
          { ...dawn, submitted: true, absent: 2 },
          { ...light, cancelled: false },
        ] as Home['today']['sessions'],
      },
    });
    expect(
      rows()
        .getAllByRole('link')
        .map(({ textContent }) => textContent),
    ).toEqual([
      `شعبة الفجر16:00 · ${text.submitted}${text.absent(2)}`,
      `شعبة النور18:00 · ${text.notStarted}`,
    ]);
    expect(await violations()).toEqual([]);
  });

  it('have not begun by the server’s clock, not the device’s', async () => {
    vi.setSystemTime(centerTime(HOME.today.day, 1200));
    const [, light] = HOME.today.sessions.map((one) => ({ ...one, cancelled: false }));
    await shows({ today: { ...HOME.today, sessions: [light] as Home['today']['sessions'] } });
    expect(rows().getByRole('link').textContent).toContain(text.notStarted);
  });

  it('say when there are none', async () => {
    await shows({ today: { ...HOME.today, sessions: [] } });
    expect(rows().getByText(text.noSessions)).toBeTruthy();
  });

  it('name the closure instead of saying that there are none', async () => {
    await shows({ today: { ...HOME.today, closure: 'عطلة شتوية', sessions: [] } });
    expect(rows().getByText('عطلة شتوية')).toBeTruthy();
    expect(rows().queryByText(text.noSessions)).toBeNull();
  });

  it('name the closure, and keep the session that was held', async () => {
    const held = HOME.today.sessions.slice(0, 1);
    await shows({ today: { ...HOME.today, closure: 'عطلة شتوية', sessions: held } });
    expect(rows().getByText('عطلة شتوية').parentElement?.textContent).toBe(
      `${text.closed} عطلة شتوية`,
    );
    expect(rows().queryByText(text.noSessions)).toBeNull();
    expect(rows().getAllByRole('link')).toHaveLength(1);
  });
});

it('can be read again after a failure', async () => {
  let failing = true;
  const { reads } = await setup(() => {
    if (!failing) return Response.json(HOME);
    return Response.json(
      { status: 500, code: 'internal_error', requestId: 'r'.repeat(32) },
      { status: 500, headers: { 'content-type': 'application/problem+json' } },
    );
  });
  failing = false;
  const retry = main().getByRole('button', { name: strings.errors.retry });
  retry.focus();
  await click(retry);
  const heading = await main().findByRole('heading', { name: text.today });
  await waitFor(() => expect(document.activeElement).toBe(heading));
  expect(reads()).toBe(2);
});
