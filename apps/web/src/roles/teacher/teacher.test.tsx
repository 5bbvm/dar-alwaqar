// The teacher's sessions and attendance in the real layout, over a fake fetch (T2.2): what is offered when, what
// is sent, what each answer does to the page, and that no way out loses choices without asking. Synthetic data.
import { addDays, centerTime, type Role } from '@dar-alwaqar/shared';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import axe from 'axe-core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { attendanceStrings } from '../../features/attendance/strings.ts';
import type { SessionAction } from '../../features/shell/types.ts';
import { createApi, type Schemas } from '../../platform/api/client.ts';
import { weekdayAndDay } from '../../platform/i18n/days.ts';
import { strings } from '../../platform/i18n/strings.ts';
import { RouterProvider } from '../../platform/router/react.tsx';
import { createBrowserHistory } from '../../platform/router/router.ts';
import { fakeApi } from '../../testing/api.ts';
import { fakeInstall } from '../../testing/install.ts';
import { fakePush } from '../../testing/push.ts';
import { ToastProvider } from '../../ui/toast.tsx';
import TeacherLayout from './layout.tsx';
import { sessionStrings } from './strings.ts';

const text = { ...sessionStrings, ...attendanceStrings };
type Listed = Schemas['TeacherSessions']['today'][number];
type View = Schemas['SessionAttendance'];

const SECTION = 'a'.repeat(32);
const TODAY = '2027-01-04';
const YESTERDAY = addDays(TODAY, -1);
const NOW = centerTime(TODAY, 970);
const HASH = 'f'.repeat(64);
const PATH = `/sessions/${SECTION}/${TODAY}/960`;
const id = (n: number): string => String(n).repeat(32);

const windowOf = (day: string, ends: number, starts: number) => ({
  opensAt: centerTime(day, starts),
  closesAt: centerTime(day, ends) + 48 * 3_600_000,
});
const listed = (change: Partial<Listed> = {}): Listed => ({
  sectionId: SECTION,
  sectionName: 'شعبة تجريبية',
  heldOn: TODAY,
  startsMinute: 960,
  endsMinute: 1050,
  state: 'open',
  students: 24,
  ...windowOf(TODAY, 1050, 960),
  ...change,
});
const student = (n: number, status: View['students'][number]['status'] = null) => ({
  studentId: id(n),
  fullName: `طالب تجريبي ${n}`,
  status,
  version: status === null ? null : 1,
  evaluationVersion: null,
});
const view = (change: Partial<View> = {}): View => {
  const { students: _count, ...session } = listed();
  return {
    ...session,
    now: NOW,
    submittedAt: null,
    students: [1, 2, 3, 4].map((n) => student(n)),
    rosterHash: HASH,
    ...change,
  };
};
const submitted = (change: Partial<View> = {}): View =>
  view({
    state: 'submitted',
    submittedAt: centerTime(TODAY, 972),
    students: [student(1, 'present'), student(2, 'absent'), student(3, 'late')],
    rosterHash: null,
    ...change,
  });
const problem = (status: number, code: string) => () =>
  Response.json(
    { type: 'about:blank', title: 't', status, code, requestId: 'r'.repeat(32) },
    { status, headers: { 'content-type': 'application/problem+json' } },
  );
const offline = () => {
  throw new TypeError('Failed to fetch');
};

let list: () => Response | Promise<Response>;
let one: () => Response | Promise<Response>;
let put: () => Response | Promise<Response>;
let patch: () => Response | Promise<Response>;
let cancel: () => Response | Promise<Response>;
let sent: { readonly call: string; readonly body: unknown }[];
const reads = (path: string) => sent.filter(({ call }) => call === `GET ${path}`).length;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] });
  vi.setSystemTime(NOW);
  window.history.replaceState(null, '', '/');
  sent = [];
  list = () =>
    Response.json({
      now: NOW,
      day: TODAY,
      closure: null,
      today: [listed()],
      pending: [],
      sent: [],
    });
  one = () => Response.json(view());
  put = () => Response.json(submitted());
  cancel = () => new Response(null, { status: 204 });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

async function open(path = '/') {
  window.history.replaceState(null, '', path);
  const { request } = createApi('https://app.example', () => undefined, (async (asked: Request) => {
    const { pathname } = new URL(asked.url);
    const body = asked.method === 'GET' ? undefined : await asked.json();
    sent.push({ call: `${asked.method} ${pathname}`, body });
    if (asked.method === 'PUT') return put();
    if (asked.method === 'PATCH') return patch();
    if (asked.method === 'POST') return cancel();
    return pathname === '/api/teacher/class-sessions' ? list() : one();
  }) as typeof fetch);
  const release = vi.fn();
  const given = {
    onSignOut: vi.fn<SessionAction>(async () => null),
    onSwitchRole: vi.fn(async (_role: Role) => null),
    onChunkFailure: vi.fn(() => true),
    holdUpdates: vi.fn(() => release),
  };
  const history = createBrowserHistory();
  render(
    <ToastProvider>
      <RouterProvider history={history}>
        <TeacherLayout
          user={{
            personId: id(9),
            fullName: 'معلم تجريبي',
            gender: 'male',
            activeRole: 'teacher',
            roles: ['teacher', 'parent'],
            mustChangePassword: false,
          }}
          api={{ ...fakeApi(), request }}
          {...given}
          onLoaded={() => undefined}
          install={fakeInstall()}
          push={fakePush()}
        />
      </RouterProvider>
    </ToastProvider>,
  );
  await waitFor(() => expect(sent.length).toBeGreaterThan(0));
  await settled();
  return { ...given, release, history };
}
const settled = () => waitFor(() => expect(main().queryByText(strings.shell.loading)).toBeNull());
const main = () => within(screen.getByRole('main'));
const dialog = () => screen.findByRole('dialog');
const click = (element: Element) =>
  act(async () => {
    fireEvent.click(element);
  });
const button = (name: string, within_ = main()) => within_.getByRole('button', { name });
const inDialog = async (name: string) => click(button(name, within(await dialog())));
const row = (n: number) => within(main().getByRole('group', { name: `طالب تجريبي ${n}` }));
const choose = (n: number, status: 'absent' | 'late' | 'excused') =>
  click(row(n).getByRole('button', { name: text.statuses[status] }));
const pressed = (n: number) =>
  row(n)
    .getAllByRole('button')
    .filter((one) => one.getAttribute('aria-pressed') === 'true')
    .map(({ textContent }) => textContent);
const submit = async () => {
  await click(button(text.send));
  await inDialog(text.send);
};
const violations = async () => {
  // An open question hides the page behind it.
  const shown = screen.queryByRole('dialog') ?? screen.getByRole('main');
  return (await axe.run(shown, { rules: { 'color-contrast': { enabled: false } } })).violations;
};

describe('the list of sessions', () => {
  const shows = (change: Partial<Schemas['TeacherSessions']>) => {
    list = () =>
      Response.json({
        now: NOW,
        day: TODAY,
        closure: null,
        today: [],
        pending: [],
        sent: [],
        ...change,
      });
    return open();
  };
  const cards = () =>
    main()
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent ?? '');

  it('offers the attendance of a session that has begun, and only says when the next begins', async () => {
    await shows({
      today: [
        listed(),
        listed({ startsMinute: 1080, endsMinute: 1140, ...windowOf(TODAY, 1140, 1080) }),
      ],
    });
    const [first, next] = cards();
    expect(first).toContain(text.missing);
    expect(first).toContain('16:00 إلى 17:30 · 24 طالبًا');
    expect(next).toContain(text.starts('18:00'));
    expect(main().getAllByRole('link')).toHaveLength(1);
    expect(main().getByRole('link').getAttribute('href')).toBe(PATH);
    // Only the one that has begun can be said not to have been held.
    expect(first).toContain(text.notHeld);
    expect(main().getAllByRole('button')).toHaveLength(1);
    expect(await violations()).toEqual([]);
  });

  it('shows what was sent or cancelled, and asks nothing of a session without students', async () => {
    await shows({
      today: [
        listed({ state: 'submitted' }),
        listed({ state: 'cancelled', startsMinute: 600 }),
        listed({ students: 0, startsMinute: 660 }),
      ],
    });
    const [sentOne, cancelled, empty] = cards();
    expect(sentOne).toContain(text.sent);
    expect(cancelled).toContain(text.cancelled);
    expect(empty).toContain(text.students(0));
    expect(
      main()
        .getAllByRole('link')
        .map(({ textContent }) => textContent),
    ).toEqual([text.show]);
  });

  it.each([
    [25.5, 'باقٍ 25 ساعة'],
    [2, 'باقٍ ساعتان'],
    [1.5, 'باقٍ ساعة واحدة'],
    [0.5, 'باقٍ أقل من ساعة'],
  ])('says how long an earlier session still waits: %s hours', async (hours, words) => {
    await shows({
      pending: [listed({ heldOn: YESTERDAY, closesAt: NOW + hours * 3_600_000 })],
    });
    const waiting = within(main().getByRole('region', { name: text.waiting }));
    expect(waiting.getByText(words)).toBeTruthy();
    expect(waiting.getByText(new RegExp(weekdayAndDay(YESTERDAY)))).toBeTruthy();
    expect(main().getByText(text.noSessions)).toBeTruthy();
  });

  it('names the earlier sessions that were sent, for a correction while there is time', async () => {
    const before = listed({
      heldOn: YESTERDAY,
      state: 'submitted',
      ...windowOf(YESTERDAY, 1050, 960),
    });
    await shows({ sent: [before] });
    const part = within(main().getByRole('region', { name: text.sentEarlier }));
    expect(part.getByText(new RegExp(weekdayAndDay(YESTERDAY)))).toBeTruthy();
    expect(part.getByRole('link').getAttribute('href')).toBe(
      `/sessions/${SECTION}/${YESTERDAY}/960`,
    );
    expect(part.queryByRole('button')).toBeNull();
    expect(main().queryByRole('region', { name: text.waiting })).toBeNull();
  });

  it('names the closure instead of saying that there are no sessions', async () => {
    await shows({ closure: 'عطلة تجريبية' });
    expect(main().getByText('عطلة تجريبية')).toBeTruthy();
    expect(main().queryByText(text.noSessions)).toBeNull();
  });

  it('goes by the server’s clock, not the device’s', async () => {
    vi.setSystemTime(NOW - 3 * 3_600_000);
    await shows({ today: [listed()] });
    expect(main().getByText(text.missing)).toBeTruthy();
  });

  it('offers the attendance once the session begins, without a reload', async () => {
    await shows({ today: [listed(windowOf(TODAY, 1140, 971))] });
    expect(main().queryByRole('link')).toBeNull();
    await act(async () => vi.advanceTimersByTime(60_000));
    expect(main().getByRole('link', { name: new RegExp(text.take) })).toBeTruthy();
    expect(reads('/api/teacher/class-sessions')).toBe(1);
  });

  it('reads the new day after midnight', async () => {
    await open();
    list = () =>
      Response.json({
        now: Date.now(),
        day: addDays(TODAY, 1),
        closure: null,
        today: [],
        pending: [],
        sent: [],
      });
    await act(async () => vi.advanceTimersByTime(8 * 3_600_000));
    await waitFor(() => expect(main().getByText(text.noSessions)).toBeTruthy());
    expect(reads('/api/teacher/class-sessions')).toBe(2);
  });

  it('offers a retry when it did not load', async () => {
    list = offline;
    await open();
    expect(main().getByRole('alert').textContent).toBe(strings.errors.offline);
    list = () =>
      Response.json({ now: NOW, day: TODAY, closure: null, today: [], pending: [], sent: [] });
    await click(button(strings.errors.retry));
    await waitFor(() => expect(main().getByText(text.noSessions)).toBeTruthy());
    // The button that asked is gone: the focus is on the heading, not nowhere.
    expect(document.activeElement?.textContent).toBe(text.title);
  });

  describe('a session that was not held', () => {
    const waiting = listed({ heldOn: YESTERDAY, ...windowOf(YESTERDAY, 1050, 960) });
    beforeEach(async () => {
      await shows({ pending: [waiting] });
      await click(
        button(text.notHeldFor(`\u2068شعبة تجريبية\u2069 · ${weekdayAndDay(YESTERDAY)}، 16:00`)),
      );
    });

    it('asks first', async () => {
      expect((await dialog()).textContent).toContain(text.notHeldBody);
      expect(await violations()).toEqual([]);
      expect(sent.filter(({ call }) => call.startsWith('POST'))).toEqual([]);
    });

    it('sends the section, the day and the start', async () => {
      await inDialog(text.notHeldConfirm);
      expect(sent.find(({ call }) => call.startsWith('POST'))).toEqual({
        call: 'POST /api/teacher/class-sessions/cancel',
        body: { sectionId: SECTION, heldOn: YESTERDAY, startsMinute: 960 },
      });
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      expect(reads('/api/teacher/class-sessions')).toBe(2);
    });

    it('keeps the question open when the connection fails', async () => {
      cancel = offline;
      await inDialog(text.notHeldConfirm);
      expect(within(await dialog()).getByRole('alert').textContent).toBe(strings.errors.offline);
      expect(reads('/api/teacher/class-sessions')).toBe(1);
    });

    it.each([
      ['session_submitted', false],
      ['session_not_open', false],
      ['stale_version', true],
    ])('reads the list again after %s', async (code, said) => {
      cancel = problem(409, code);
      await inDialog(text.notHeldConfirm);
      await waitFor(() => expect(reads('/api/teacher/class-sessions')).toBe(2));
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(main().queryByRole('alert') !== null).toBe(said);
    });
  });
});

describe('the attendance list', () => {
  it('has everyone present; a tap makes an exception, and a second tap takes it back', async () => {
    await open(PATH);
    expect(screen.getByRole('heading', { level: 1 }).textContent).toContain('شعبة تجريبية');
    expect(main().getByRole('status').textContent).toBe(text.everyone);
    await choose(2, 'absent');
    await choose(3, 'late');
    expect([pressed(1), pressed(2), pressed(3)]).toEqual([[], ['غائب'], ['متأخر']]);
    await choose(3, 'excused');
    expect(main().getByRole('status').textContent).toBe('غائب: 1 · معذور: 1');
    await choose(3, 'excused');
    expect(pressed(3)).toEqual([]);
    expect(await violations()).toEqual([]);
  });

  it('confirms with the counts and the names, then sends only the exceptions', async () => {
    await open(PATH);
    await choose(2, 'absent');
    await choose(3, 'late');
    await click(button(text.send));
    const words = (await dialog()).textContent?.replace(/[\u2068\u2069]/g, '');
    expect(words).toContain('غائب: 1 · متأخر: 1 · حاضر: 2');
    expect(words).toContain('غائب: طالب تجريبي 2');
    expect(words).toContain('متأخر: طالب تجريبي 3');
    expect(await violations()).toEqual([]);
    expect(sent.some(({ call }) => call.startsWith('PUT'))).toBe(false);
    await inDialog(text.send);
    expect(sent.at(-1)).toEqual({
      call: `PUT /api/teacher/class-sessions/${SECTION}/${TODAY}/960/attendance`,
      body: {
        rosterHash: HASH,
        exceptions: [
          { studentId: id(2), status: 'absent' },
          { studentId: id(3), status: 'late' },
        ],
      },
    });
    await waitFor(() => expect(main().getByText(text.sentAt('16:12'))).toBeTruthy());
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByText(text.done)).toBeTruthy();
    expect(
      main()
        .getAllByRole('listitem')
        .map(({ textContent }) => textContent),
    ).toEqual([
      'طالب تجريبي 1تقييمتصحيح',
      'طالب تجريبي 3متأخرتقييمتصحيح',
      'طالب تجريبي 2غائبتصحيح',
    ]);
    expect(main().queryByRole('button', { name: text.send })).toBeNull();
    expect(await violations()).toEqual([]);
  });

  it('sends nothing when the teacher goes back to the list', async () => {
    await open(PATH);
    await choose(2, 'absent');
    await click(button(text.send));
    await inDialog(text.goBack);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pressed(2)).toEqual(['غائب']);
    expect(sent.every(({ call }) => call.startsWith('GET'))).toBe(true);
  });

  it('keeps the choices when the connection fails, and sends the same ones again with one tap', async () => {
    put = offline;
    await open(PATH);
    await choose(2, 'absent');
    await submit();
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.offline));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(pressed(2)).toEqual(['غائب']);
    put = () => Response.json(submitted());
    await click(button(strings.errors.retry));
    await waitFor(() => expect(main().getByText(text.sentAt('16:12'))).toBeTruthy());
    const puts = sent.filter(({ call }) => call.startsWith('PUT'));
    expect(puts).toHaveLength(2);
    expect(puts[1]).toEqual(puts[0]);
  });

  it('takes no choice while the same ones are on their way, and keeps the focus there', async () => {
    put = offline;
    await open(PATH);
    await choose(2, 'absent');
    await submit();
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    for (const answer of [offline, () => Response.json(submitted())]) {
      const waiting = Promise.withResolvers<void>();
      put = async () => {
        await waiting.promise;
        return answer();
      };
      await click(button(strings.errors.retry));
      const late = row(3).getByRole('button', { name: text.statuses.late });
      expect(late.getAttribute('aria-disabled')).toBe('true');
      await click(late);
      expect(pressed(3)).toEqual([]);
      await act(async () => waiting.resolve());
      if (answer !== offline) break;
      await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
      expect(late.getAttribute('aria-disabled')).toBeNull();
      expect([pressed(2), pressed(3)]).toEqual([['غائب'], []]);
    }
    await waitFor(() => expect(main().getByText(text.sentAt('16:12'))).toBeTruthy());
    const bodies = sent.filter(({ call }) => call.startsWith('PUT')).map(({ body }) => body);
    expect(new Set(bodies.map((body) => JSON.stringify(body))).size).toBe(1);
  });

  it('brings every answer into view and gives it the focus', async () => {
    const scrolled = vi.spyOn(Element.prototype, 'scrollIntoView');
    put = offline;
    await open(PATH);
    await submit();
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    const focused = () => document.activeElement?.contains(main().getByRole('alert'));
    await waitFor(() => expect(focused()).toBe(true));
    expect(document.activeElement?.tagName).toBe('DIV');
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(1));
    await click(button(strings.errors.retry));
    await waitFor(() => expect(scrolled).toHaveBeenCalledTimes(2));
    expect(focused()).toBe(true);
    scrolled.mockRestore();
  });

  it('names who joined in the next question too, also when the new list came late', async () => {
    put = problem(409, 'roster_changed');
    await open(PATH);
    await choose(2, 'absent');
    one = offline;
    await submit();
    await waitFor(() => expect(button(strings.errors.retry)).toBeTruthy());
    one = () => Response.json(view({ students: [1, 2, 3, 4, 5].map((n) => student(n)) }));
    await click(button(strings.errors.retry));
    const plain = (element: Element) => element.textContent?.replace(/[\u2068\u2069]/g, '');
    await waitFor(() =>
      expect(plain(main().getByRole('alert'))).toContain(text.joined('طالب تجريبي 5')),
    );
    expect(pressed(2)).toEqual(['غائب']);
    await click(button(text.send));
    expect(plain(await dialog())).toContain(text.joined('طالب تجريبي 5'));
  });

  it('asks again after a failure when the choices changed', async () => {
    put = offline;
    await open(PATH);
    await submit();
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    await choose(1, 'late');
    expect(main().queryByRole('alert')).toBeNull();
    await click(button(text.send));
    expect((await dialog()).textContent).toContain('متأخر: 1');
    expect(sent.filter(({ call }) => call.startsWith('PUT'))).toHaveLength(1);
  });

  it('shows the result when someone else sent it first', async () => {
    put = problem(409, 'session_submitted');
    await open(PATH);
    await choose(1, 'absent');
    one = () => Response.json(submitted());
    await submit();
    await waitFor(() => expect(main().getByText(text.recorded)).toBeTruthy());
    expect(main().getByText('طالب تجريبي 2')).toBeTruthy();
    expect(main().queryByRole('group')).toBeNull();
  });

  it('keeps the choices of a changed list, says who joined and left, and confirms anew', async () => {
    put = problem(409, 'roster_changed');
    await open(PATH);
    await choose(2, 'absent');
    await choose(4, 'late');
    one = () =>
      Response.json(
        view({ students: [1, 2, 3, 5].map((n) => student(n)), rosterHash: 'e'.repeat(64) }),
      );
    await submit();
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    const words = main()
      .getByRole('alert')
      .textContent?.replace(/[\u2068\u2069]/g, '');
    expect(words).toContain(text.joined('طالب تجريبي 5'));
    expect(words).toContain(text.gone('طالب تجريبي 4'));
    expect(pressed(2)).toEqual(['غائب']);
    put = () => Response.json(submitted());
    await submit();
    expect(sent.at(-1)?.body).toEqual({
      rosterHash: 'e'.repeat(64),
      exceptions: [{ studentId: id(2), status: 'absent' }],
    });
  });

  it.each([
    ['cancelled', { state: 'cancelled' } as const, text.cancelledLong],
    ['too late', { closesAt: NOW } as const, text.overLong],
  ])('shows why when it became %s meanwhile', async (_why, change, words) => {
    put = problem(409, 'session_not_open');
    await open(PATH);
    await choose(1, 'absent');
    one = () => Response.json(view({ ...change, students: [], rosterHash: null }));
    await submit();
    await waitFor(() => expect(main().getByText(words)).toBeTruthy());
    expect(main().queryByRole('alert')).toBeNull();
    // Nothing is left to lose.
    await click(main().getByRole('link', { name: text.back }));
    expect(window.location.pathname).toBe('/');
  });

  it('shows an unexpected refusal with its reference, and keeps the choices', async () => {
    put = problem(500, 'internal_error');
    await open(PATH);
    await choose(1, 'absent');
    await submit();
    await waitFor(() =>
      expect(main().getByRole('alert').textContent).toContain(strings.errors.unexpected),
    );
    expect(pressed(1)).toEqual(['غائب']);
  });

  it('asks for the list when a session opened too early begins', async () => {
    const early = { ...windowOf(TODAY, 1050, 971), students: [], rosterHash: null };
    one = () => Response.json(view(early));
    await open(PATH);
    expect(main().getByText(text.starts('16:00'))).toBeTruthy();
    one = () => Response.json(view({ now: NOW + 60_000 }));
    await act(async () => vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(row(1)).toBeTruthy());
  });

  it('says that it is too late by the server’s clock, not the device’s', async () => {
    const { closesAt } = view();
    one = () => Response.json(view({ now: closesAt, students: [], rosterHash: null }));
    await open(PATH);
    expect(main().getByText(text.overLong)).toBeTruthy();
  });

  it('has nothing to send for a section without students', async () => {
    one = () => Response.json(view({ students: [], rosterHash: null }));
    await open(PATH);
    expect(main().getByText(text.nobody)).toBeTruthy();
    expect(main().queryByRole('button')).toBeNull();
  });

  it('says so when the session is not the teacher’s', async () => {
    one = problem(404, 'not_found');
    await open(PATH);
    expect(main().getByRole('alert').textContent).toBe(strings.errors.notFound);
    await click(main().getByRole('link', { name: text.back }));
    await waitFor(() => expect(main().getByText(text.missing)).toBeTruthy());
  });

  it.each(['/sessions/1', `${PATH}/more`, `/sessions/${SECTION}/${TODAY}/x`])(
    'opens the list for the address %s',
    async (path) => {
      await open(path);
      expect(window.location.pathname).toBe('/');
      expect(main().getByText(text.missing)).toBeTruthy();
    },
  );
});

describe('correcting a status', () => {
  const name = (n: number) => `\u2068طالب تجريبي ${n}\u2069`;
  const ask = (n: number) => click(button(text.correctNamed(name(n))));
  const pick = async (status: 'present' | 'absent' | 'late' | 'excused') =>
    click(within(await dialog()).getByRole('radio', { name: text.statuses[status] }));
  const patches = () => sent.filter(({ call }) => call.startsWith('PATCH'));
  const statuses = () =>
    main()
      .getAllByRole('listitem')
      .map(({ textContent }) => textContent?.replace(text.correct, ''));
  beforeEach(() => {
    one = () => Response.json(submitted());
    patch = () =>
      Response.json(
        submitted({
          students: [student(1, 'present'), student(2, 'late'), student(3, 'late')],
        }),
      );
  });

  it('shows the status, sends the new one with the version it was made from, and shows the result', async () => {
    await open(PATH);
    await ask(2);
    const asked = within(await dialog());
    expect(asked.getByText(text.current('غائب'))).toBeTruthy();
    expect(asked.getByText(text.logged)).toBeTruthy();
    expect(await violations()).toEqual([]);
    // The same status is no correction.
    await inDialog(text.saveCorrection);
    expect(patches()).toEqual([]);
    await pick('late');
    await inDialog(text.saveCorrection);
    expect(patches()).toEqual([
      {
        call: `PATCH /api/teacher/class-sessions/${SECTION}/${TODAY}/960/attendance/${id(2)}`,
        body: { status: 'late', version: 1 },
      },
    ]);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(statuses()).toEqual([
      'طالب تجريبي 1تقييم',
      'طالب تجريبي 2متأخرتقييم',
      'طالب تجريبي 3متأخرتقييم',
    ]);
    expect(screen.getByText(text.corrected)).toBeTruthy();
    expect(reads(`/api/teacher/class-sessions/${SECTION}/${TODAY}/960`)).toBe(1);
  });

  it('keeps the question and the choice when the connection fails', async () => {
    await open(PATH);
    await ask(2);
    await pick('late');
    const answer = patch;
    patch = offline;
    await inDialog(text.saveCorrection);
    expect(within(await dialog()).getByRole('alert').textContent).toBe(strings.errors.offline);
    patch = answer;
    await inDialog(text.saveCorrection);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches()[1]).toEqual(patches()[0]);
  });

  it('changes nothing on the way back', async () => {
    await open(PATH);
    await ask(2);
    await pick('excused');
    await inDialog(strings.shell.cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(patches()).toEqual([]);
    expect(statuses()[2]).toBe('طالب تجريبي 2غائب');
  });

  it('shows the present status when a colleague corrected it first', async () => {
    await open(PATH);
    await ask(2);
    await pick('late');
    patch = problem(409, 'stale_version');
    one = () => Response.json(submitted({ students: [student(2, 'excused')] }));
    await inDialog(text.saveCorrection);
    await waitFor(() =>
      expect(main().getByRole('alert').textContent).toBe(text.correctedMeanwhile),
    );
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statuses()).toEqual(['طالب تجريبي 2معذور']);
  });

  it('says that nothing was saved when the student is no longer on the list', async () => {
    await open(PATH);
    await ask(2);
    await pick('late');
    patch = problem(404, 'not_found');
    one = () => Response.json(submitted({ students: [student(1, 'present')] }));
    await inDialog(text.saveCorrection);
    await waitFor(() => expect(main().getByRole('alert').textContent).toBe(text.studentGone));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(statuses()).toEqual(['طالب تجريبي 1تقييم']);
  });

  it('only shows the statuses once the time is over', async () => {
    await open(PATH);
    await ask(2);
    await pick('late');
    patch = problem(409, 'session_not_open');
    one = () => Response.json(submitted({ now: submitted().closesAt }));
    await inDialog(text.saveCorrection);
    await waitFor(() => expect(main().getByText(text.closed)).toBeTruthy());
    expect(main().queryByRole('alert')).toBeNull();
    expect(main().queryByRole('button')).toBeNull();
    expect(statuses()[2]).toBe('طالب تجريبي 2غائب');
    expect(await violations()).toEqual([]);
  });

  it('is offered until 48 hours after the class, by the server’s clock', async () => {
    const { closesAt } = submitted();
    one = () => Response.json(submitted({ now: closesAt - 30_000 }));
    await open(PATH);
    expect(main().getByText(text.until(`${weekdayAndDay('2027-01-06')}، 17:30`))).toBeTruthy();
    expect(main().queryByText(text.closed)).toBeNull();
    await act(async () => vi.advanceTimersByTime(30_000));
    expect(main().getByText(text.closed)).toBeTruthy();
    expect(main().queryByRole('button')).toBeNull();
  });
});

describe('leaving a list that was not sent', () => {
  const exams = () => screen.getAllByRole('link', { name: strings.tabs.exams })[0] as HTMLElement;
  const back = () =>
    act(async () => {
      const popped = new Promise((done) =>
        window.addEventListener('popstate', done, { once: true }),
      );
      window.history.back();
      await popped;
    });
  const asks = async () => expect((await dialog()).textContent).toContain(text.leaveBody);

  it('asks before a link, stays with the choices, and leaves when told to', async () => {
    const { holdUpdates, release } = await open(PATH);
    await choose(2, 'absent');
    expect(holdUpdates).toHaveBeenCalled();
    await click(exams());
    await asks();
    expect(await violations()).toEqual([]);
    await inDialog(text.stay);
    expect(window.location.pathname).toBe(PATH);
    expect(pressed(2)).toEqual(['غائب']);
    expect(release).not.toHaveBeenCalled();
    await click(exams());
    await inDialog(text.leave);
    expect(window.location.pathname).toBe('/exams');
    await waitFor(() => expect(release).toHaveBeenCalled());
  });

  it('asks nothing when nothing was chosen, or when every choice was taken back', async () => {
    await open(PATH);
    await choose(2, 'absent');
    await choose(2, 'absent');
    await click(exams());
    expect(window.location.pathname).toBe('/exams');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('asks on Back, and again after staying', async () => {
    await open(PATH);
    await choose(2, 'absent');
    for (let time = 0; time < 2; time += 1) {
      await back();
      await asks();
      await inDialog(text.stay);
      expect(window.location.pathname).toBe(PATH);
    }
    await back();
    await inDialog(text.leave);
    expect(window.location.pathname).toBe('/');
  });

  it('closes its own question on Back', async () => {
    await open(PATH);
    await choose(2, 'absent');
    await click(button(text.send));
    await dialog();
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pressed(2)).toEqual(['غائب']);
  });

  it('asks nothing after it was sent', async () => {
    const { release } = await open(PATH);
    await choose(2, 'absent');
    await submit();
    await waitFor(() => expect(main().getByText(text.sentAt('16:12'))).toBeTruthy());
    expect(release).toHaveBeenCalled();
    await back();
    expect(screen.queryByRole('dialog')).toBeNull();
    await waitFor(() => expect(window.location.pathname).toBe('/'));
  });

  it('waits for the answer before it follows a link', async () => {
    await open(PATH);
    await choose(2, 'absent');
    put = offline;
    await submit();
    await waitFor(() => expect(main().getByRole('alert')).toBeTruthy());
    const answer = Promise.withResolvers<Response>();
    put = () => answer.promise;
    await click(button(strings.errors.retry));
    await click(exams());
    expect(window.location.pathname).toBe(PATH);
    expect(screen.queryByText(text.leaveBody)).toBeNull();
    await act(async () => answer.resolve(Response.json(submitted())));
    await waitFor(() => expect(main().getByText(text.sentAt('16:12'))).toBeTruthy());
    await click(exams());
    expect(window.location.pathname).toBe('/exams');
  });

  it('closes the question on Back, and does not turn it into another one', async () => {
    await open(PATH);
    await choose(2, 'absent');
    await click(exams());
    await asks();
    await back();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(window.location.pathname).toBe(PATH);
    expect(pressed(2)).toEqual(['غائب']);
  });

  it('makes the browser ask before the tab closes', async () => {
    await open(PATH);
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event.defaultPrevented;
    };
    expect(close()).toBe(false);
    await choose(2, 'absent');
    expect(close()).toBe(true);
    await choose(2, 'absent');
    expect(close()).toBe(false);
    // Also while an answer is on its way, with everyone present.
    const answer = Promise.withResolvers<Response>();
    put = () => answer.promise;
    await submit();
    expect(close()).toBe(true);
    await act(async () => answer.resolve(Response.json(submitted())));
    await waitFor(() => expect(close()).toBe(false));
  });

  it('asks before signing out, and shows a failed sign-out with the choices still there', async () => {
    const { onSignOut } = await open(PATH);
    onSignOut.mockResolvedValue({ text: strings.shell.signOutFailed });
    await choose(2, 'absent');
    await click(screen.getByRole('button', { name: strings.shell.account }));
    await inDialog(strings.shell.signOut);
    const confirm = within(await dialog()).queryByRole('button', { name: strings.shell.signOut });
    if (confirm !== null) await click(confirm);
    await waitFor(async () => expect((await dialog()).textContent).toContain(text.leaveBody));
    expect(onSignOut).not.toHaveBeenCalled();
    await inDialog(text.leave);
    expect(onSignOut).toHaveBeenCalledTimes(1);
    expect((await dialog()).textContent).toContain(strings.shell.signOutFailed);
    await inDialog(text.stay);
    expect(pressed(2)).toEqual(['غائب']);
  });
});
